// Goes back to the page the person wanted as soon as Junction can be reached.
const back = () => fetch('/healthz').then((r) => r.ok && location.reload(), () => {});
document.getElementById('retry').onclick = () => location.reload();
addEventListener('online', back);
setInterval(back, 5000);
