window.BIOBLING_THEMES=Object.fromEntries([
 ['emerald','Xanh rừng','#266f51','#1f503c','#164e35','#23694b','#0f3928'],
 ['ocean','Xanh đại dương','#1d4ed8','#1e3a8a','#1e3a8a','#2563eb','#0f172a'],
 ['royal','Tím di truyền','#6d28d9','#4c1d95','#4c1d95','#7c3aed','#1e1b4b'],
 ['amber','Cam năng lượng','#b45309','#78350f','#78350f','#d97706','#451a03'],
 ['rose','Hồng thạch anh','#be185d','#831843','#831843','#db2777','#500724'],
 ['teal','Ngọc lam','#0f766e','#134e4a','#134e4a','#0d9488','#042f2e'],
 ['midnight','Đêm xanh','#475569','#1e293b','#0f172a','#475569','#172554'],
 ['sunset','Hoàng hôn','#c2410c','#7c2d12','#7c2d12','#be185d','#581c87']
].map(([key,label,green,dark,a,b,c])=>[key,{label,green,dark,strip:dark,card:`linear-gradient(135deg, ${a} 0%, ${b} 55%, ${c} 100%)`}]));
