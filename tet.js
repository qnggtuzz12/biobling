// One local, ungraded activity shared by both home screens.
(() => {
  'use strict';
  const gifts = [
    {
      wish: 'Chúc bạn năm mới học đâu nhớ đó, gặp câu khó vẫn bình tĩnh tìm ra cách giải!',
      question: 'Bào quan nào giúp lá dong xanh dùng ánh sáng để quang hợp?',
      choices: ['Ti thể', 'Lục lạp', 'Không bào'],
      answer: 1,
      why: 'Lục lạp chứa diệp lục hấp thụ ánh sáng cho quá trình quang hợp.'
    },
    {
      wish: 'Chúc bạn tự tin bước vào phòng thi và bước ra với nụ cười tươi như hoa đào!',
      question: 'Hạt phấn của hoa đào được tạo ra ở đâu?',
      choices: ['Bao phấn', 'Đầu nhụy', 'Cánh hoa'],
      answer: 0,
      why: 'Bao phấn nằm trên chỉ nhị. Các hạt phấn hình thành trong túi phấn của bao phấn.'
    },
    {
      wish: 'Chúc bạn năm mới đủ sức bền để theo đuổi mục tiêu và đủ thời gian để tận hưởng từng ngày!',
      question: 'Trong gạo nếp dùng để gói bánh chưng, chất nào là nguồn dự trữ năng lượng chính?',
      choices: ['Cellulose', 'Glycogen', 'Tinh bột'],
      answer: 2,
      why: 'Hạt lúa dự trữ năng lượng chủ yếu dưới dạng tinh bột trong nội nhũ.'
    },
    {
      wish: 'Chúc những điều bạn chăm chút mỗi ngày đều đơm hoa kết trái trong năm mới!',
      question: 'Sau thụ tinh, bộ phận nào của hoa quýt phát triển thành quả?',
      choices: ['Noãn', 'Bầu nhụy', 'Chỉ nhị'],
      answer: 1,
      why: 'Ở cây quýt, bầu nhụy phát triển thành quả, còn noãn đã thụ tinh phát triển thành hạt.'
    },
    {
      wish: 'Chúc bạn có những giờ học thật vui và luôn gặp được người bạn cùng tiến!',
      question: 'Khi muối dưa hành, nhóm vi sinh vật nào tạo ra vị chua đặc trưng?',
      choices: ['Vi khuẩn lactic', 'Vi khuẩn nitrat hóa', 'Vi khuẩn cố định đạm'],
      answer: 0,
      why: 'Vi khuẩn lactic chuyển hóa đường trong nguyên liệu, tạo ra axit lactic làm dưa có vị chua.'
    },
    {
      wish: 'Chúc bạn gieo một chút tò mò mỗi ngày và gặt được thật nhiều khám phá hay!',
      question: 'Khi hạt đậu xanh nảy mầm, bộ phận nào thường nhú ra đầu tiên?',
      choices: ['Chồi mầm', 'Lá mầm', 'Rễ mầm'],
      answer: 2,
      why: 'Rễ mầm mọc ra trước, giúp cây con bám vào đất và hút nước.'
    }
  ];

  const dialog = document.getElementById('tetGift');
  const wish = dialog.querySelector('#tetWish');
  const quiz = dialog.querySelector('#tetQuiz');
  const answers = dialog.querySelector('.tet-answers');
  const result = dialog.querySelector('.tet-result');
  const next = dialog.querySelector('.tet-next');
  const close = dialog.querySelector('.tet-close');
  let index = Math.floor(Math.random() * gifts.length);

  function draw() {
    const gift = gifts[index];
    index = (index + 1) % gifts.length;
    wish.textContent = gift.wish;
    quiz.textContent = gift.question;
    next.hidden = true;
    result.textContent = '';
    const options = gift.choices.map((choice, i) => {
      const option = document.createElement('button');
      option.type = 'button';
      option.textContent = choice;
      option.addEventListener('click', () => {
        if (!next.hidden) return;
        options.forEach((button, j) => {
          button.setAttribute('aria-disabled', 'true');
          button.tabIndex = -1;
          if (j === gift.answer) button.classList.add('tet-correct');
          else if (j === i) button.classList.add('tet-wrong');
        });
        result.textContent = (i === gift.answer ? 'Chính xác! ' : 'Đáp án đúng là “' + gift.choices[gift.answer] + '”. ') + gift.why;
        next.hidden = false;
        next.scrollIntoView({block: 'nearest'});
      });
      return option;
    });
    answers.replaceChildren(...options);
    dialog.scrollTop = 0;
  }

  document.querySelectorAll('.tet-tree').forEach(button => {
    button.addEventListener('click', () => {
      draw();
      dialog.showModal();
    });
  });
  next.addEventListener('click', () => {
    draw();
    close.focus({preventScroll: true});
  });
  close.addEventListener('click', () => dialog.close());
  dialog.addEventListener('click', event => {
    if (event.target === dialog) dialog.close();
  });
  window.addEventListener('hashchange', () => dialog.close());
})();
