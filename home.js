const idea = document.querySelector('#idea');
const form = document.querySelector('#prompt');
document.querySelectorAll('[data-prompt]').forEach((btn) => {
  btn.addEventListener('click', () => {
    idea.value = btn.getAttribute('data-prompt') || '';
    const id = btn.getAttribute('data-template');
    let hidden = form.querySelector('input[name="template"]');
    if (!hidden) { hidden = document.createElement('input'); hidden.type = 'hidden'; hidden.name = 'template'; form.appendChild(hidden); }
    hidden.value = id || '';
    idea.focus();
  });
});
const mic = document.querySelector('#mic');
const hint = document.querySelector('#mic-hint');
const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
if (!SR) { mic.hidden = true; if (hint) hint.hidden = false; }
else mic.addEventListener('click', () => {
  const rec = new SR();
  rec.lang = 'en-IN';
  rec.onresult = (e) => { idea.value = e.results[0][0].transcript; };
  try { rec.start(); } catch { /* already listening */ }
});
