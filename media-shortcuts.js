// The catalog owns the form, class picker, session allocation, preview and save.
// Only one set of its field IDs may be connected to the document at a time.
(() => {
  'use strict';
  const byId = id => document.getElementById(id);
  const original = document.querySelector('#class_admin .upload-studio-panel form');
  if (!original) return;
  const template = original.cloneNode(true);
  const pages = [
    {id: 'documents', type: 'drive_doc', label: 'tài liệu', selection: () => [currentDocClassFilter, currentDocFilter]},
    {id: 'videos', type: 'drive_video', label: 'video', selection: () => [currentVidClassFilter, currentVidFilter]}
  ];
  const canPublish = () => currentUser?.role === 'admin' && currentUser.status === 'approved';
  const identity = () => currentUser?.uid ?? currentUser?.id;
  const isActive = page => byId(page.id).classList.contains('active');
  let active = null;

  function restore(editor, focus = false) {
    if (active !== editor) return;
    if (currentClassPickerId === 'mediaClassPicker') closeClassPicker();
    editor.panel.remove();
    editor.slot.replaceWith(original);
    editor.page.button.setAttribute('aria-expanded', 'false');
    active = null;
    editor.page.button.disabled = false;
    if (focus) editor.page.button.focus({preventScroll:true});
  }

  function synchronize() {
    const allowed = canPublish();
    if (active && (!allowed || active.owner !== identity() || (!active.busy && !isActive(active.page)))) {
      restore(active);
    }
    for (const page of pages) {
      page.button.hidden = !allowed;
      page.button.disabled = !!active?.busy;
    }
  }

  function finish(editor, type, destinations) {
    const here = isActive(editor.page);
    restore(editor, here);
    if (!here || !canPublish()) return;
    const target = pages.find(p => p.type === type);
    const [selected] = editor.page.selection();
    const cid = destinations.find(id => id === selected) || destinations[0];
    // Show the newly published item even if the previous filter excluded it.
    if (type === 'drive_video') {
      currentVidClassFilter = cid;
      currentVidFilter = 'all';
    } else {
      currentDocClassFilter = cid;
      currentDocFilter = 'all';
    }
    if (target !== editor.page) navigateTo(target.id);
    else if (type === 'drive_video') initVideosView();
    else initDocumentsView();
  }

  function open(page) {
    if (!canPublish() || !isActive(page) || active?.busy) return;
    if (active?.page === page) return active.cancel();
    if (active) restore(active);
    if (original.querySelector('[type=submit]').disabled) {
      showToast('Vui lòng chờ học liệu trước được lưu.');
      return;
    }
    const panel = document.createElement('section');
    panel.id = page.id + 'Upload';
    panel.className = 'upload-studio-panel quick-media';
    panel.setAttribute('aria-labelledby', panel.id + 'Title');
    panel.innerHTML = `<div class="quick-media-bar">
      <h2 id="${panel.id}Title" tabindex="-1"></h2>
      <div><button type="button" class="secondary use-current">Dùng lớp đang xem</button>
      <button type="button" class="secondary cancel-upload">Hủy</button></div>
    </div>`;
    const form = template.cloneNode(true);
    form.removeAttribute('onsubmit');
    const slot = document.createElement('div');
    closeClassPicker();
    original.replaceWith(slot);
    panel.append(form);
    page.header.after(panel);
    const editor = active = {page, panel, slot, owner:identity(), busy:false};
    const title = panel.querySelector('h2');
    const submit = form.querySelector('[type=submit]');
    const useCurrent = panel.querySelector('.use-current');
    const type = byId('mediaTypeSelect');
    for (const label of form.querySelectorAll('.field > label')) {
      const input = label.parentElement.querySelector('input,select');
      if (input?.id) label.htmlFor = input.id;
    }
    for (const option of type.options) {
      option.textContent = option.value === 'drive_video' ? 'Video bài giảng (Drive)' : 'Tài liệu (Google hoặc PDF)';
    }
    function labelForm() {
      const target = pages.find(p => p.type === type.value);
      title.textContent = 'Thêm ' + target.label;
      submit.textContent = 'Đăng ' + target.label;
      byId('mediaTitle').placeholder = type.value === 'drive_video' ? 'Ví dụ: Bài giảng di truyền học' : 'Ví dụ: Đề ôn tập học kì I';
    }
    type.value = page.type;
    DocumentReader.setup(form);
    type.onchange = labelForm;
    labelForm();
    const allocation = byId('mediaSessionAllocation');
    function prefill(manual = false) {
      const [cid, sid] = page.selection();
      const ids = normalizePickerIds(cid ? [cid] : []);
      if (!ids.length && manual) {
        showToast('Hãy chọn một lớp ở danh sách bên dưới trước.');
        return;
      }
      renderClassPicker('mediaClassPicker', ids);
      const valid = ids.length && classSessions(cid).some(s => s.id === sid);
      renderSessionAllocation('mediaClassPicker', allocation.id, valid ? {[cid]:sid} : {});
    }
    prefill();
    useCurrent.onclick = () => prefill(true);
    updateUploadUrlPreviewHint();
    editor.cancel = () => {
      if (editor.busy) return;
      if (['mediaTitle','mediaUrl','mediaNote','mediaDeadline','mediaPdf'].some(id => byId(id).value.trim()) &&
          !safeConfirm('Bỏ nội dung chưa đăng?')) return;
      restore(editor, true);
    };
    panel.querySelector('.cancel-upload').onclick = editor.cancel;
    form.onsubmit = async event => {
      event.preventDefault();
      if (editor.busy || active !== editor || !isActive(page) || editor.owner !== identity() || !requireAdmin()) return;
      closeClassPicker();
      const kind = type.value;
      const destinations = selectedConcreteClasses('mediaClassPicker');
      // The shared handler resets the form only after a confirmed catalog write.
      let saved = false;
      const onReset = () => { saved = true; };
      form.addEventListener('reset', onReset);
      editor.busy = true;
      synchronize();
      try {
        const result = handleUploadMedia(event);
        if (submit.disabled) {
          submit.textContent = 'Đang đăng…';
          panel.inert = true;
          panel.setAttribute('aria-busy','true');
          slot.textContent = 'Đang đăng học liệu…';
        }
        await result;
        if (active === editor && saved) finish(editor, kind, destinations);
      } finally {
        form.removeEventListener('reset', onReset);
        editor.busy = false;
        if (active === editor) {
          panel.inert = false;
          panel.removeAttribute('aria-busy');
          labelForm();
        }
        synchronize();
      }
    };
    page.button.setAttribute('aria-expanded', 'true');
    title.focus({preventScroll:true});
    panel.scrollIntoView({block:'nearest'});
  }

  const observer = new MutationObserver(synchronize);
  for (const page of pages) {
    const section = byId(page.id);
    page.header = section.querySelector('.page-header');
    const button = page.button = document.createElement('button');
    button.type = 'button';
    button.hidden = true;
    button.className = 'primary media-add';
    button.setAttribute('aria-expanded', 'false');
    button.setAttribute('aria-controls', page.id + 'Upload');
    button.innerHTML = '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg>';
    button.append('Thêm ' + page.label);
    button.onclick = () => open(page);
    page.header.append(button);
    observer.observe(section, {attributes:true, attributeFilter:['class']});
  }
  // Account changes also occur without navigation (logout or role change).
  observer.observe(byId('userRoleDisplay'), {childList:true});
  observer.observe(document.body, {attributes:true, attributeFilter:['class']});
  synchronize();
})();
