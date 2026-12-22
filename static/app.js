const $ = (s, root=document) => root.querySelector(s);
const feed = $('#feed');
const authDialog = $('#authDialog');
const themeToggle = $('#themeToggle');
const themes = [
  { id: 'paper', label: 'Бумага', color: '#f3f0e8' },
  { id: 'cosmic', label: 'Космос', color: '#080d18' },
  { id: 'dusk', label: 'Сумерки', color: '#eee6e8' }
];
const themeStorageKey = 'nikolai-lol-theme';

function readSavedTheme() {
  try {
    const saved = localStorage.getItem(themeStorageKey);
    return themes.some(theme => theme.id === saved) ? saved : 'paper';
  } catch {
    return 'paper';
  }
}

function applyTheme(themeId) {
  const theme = themes.find(item => item.id === themeId) || themes[0];
  document.documentElement.dataset.theme = theme.id;
  $('.theme-name', themeToggle).textContent = theme.label;
  themeToggle.setAttribute('aria-label', `Сменить тему. Сейчас выбрана ${theme.label}`);
  themeToggle.title = `Тема: ${theme.label}. Нажми, чтобы сменить.`;
  const themeColor = $('meta[name="theme-color"]');
  if (themeColor) themeColor.content = theme.color;
  try {
    localStorage.setItem(themeStorageKey, theme.id);
  } catch {
    // The theme still works for this page when storage is unavailable.
  }
}

themeToggle.addEventListener('click', () => {
  const currentIndex = themes.findIndex(theme => theme.id === document.documentElement.dataset.theme);
  const nextTheme = themes[(currentIndex + 1) % themes.length];
  applyTheme(nextTheme.id);
});

applyTheme(readSavedTheme());
const pushToggle=$('#pushToggle');
let pushRegistration=null;
function pushKeyBytes(value){const padded=value+'='.repeat((4-value.length%4)%4);const raw=atob(padded.replace(/-/g,'+').replace(/_/g,'/'));return Uint8Array.from(raw,c=>c.charCodeAt(0));}
async function setupPush(){try{const config=await api('/api/push/config');if(!config.enabled||!('serviceWorker' in navigator)||!('PushManager' in window)||!('Notification' in window))return;pushRegistration=await navigator.serviceWorker.register('/sw.js');const sub=await pushRegistration.pushManager.getSubscription();pushToggle.classList.remove('hidden');pushToggle.textContent=sub?'Отключить уведомления':'Включить уведомления';pushToggle.dataset.enabled=sub?'true':'false';}catch{pushToggle.classList.add('hidden');}}
pushToggle.addEventListener('click',async()=>{pushToggle.disabled=true;try{if(!pushRegistration)throw Error('unavailable');const existing=await pushRegistration.pushManager.getSubscription();if(existing){await api('/api/push/unsubscribe',{method:'POST',body:JSON.stringify({endpoint:existing.endpoint})});await existing.unsubscribe();pushToggle.textContent='Включить уведомления';pushToggle.dataset.enabled='false';return;}const permission=await Notification.requestPermission();if(permission!=='granted')throw Error('permission_denied');const config=await api('/api/push/config');const sub=await pushRegistration.pushManager.subscribe({userVisibleOnly:true,applicationServerKey:pushKeyBytes(config.publicKey)});await api('/api/push/subscribe',{method:'POST',body:JSON.stringify({subscription:sub.toJSON()})});pushToggle.textContent='Отключить уведомления';pushToggle.dataset.enabled='true';}catch(e){pushToggle.textContent=e.message==='permission_denied'?'Разреши уведомления в браузере':'Не удалось включить';}finally{pushToggle.disabled=false;}});

let currentUser = null;
let authMode = 'login';

async function api(path, options={}) {
  const response = await fetch(path, {credentials:'same-origin', ...options, headers:{'Content-Type':'application/json', ...(options.headers||{})}});
  const raw = await response.text();
  let data;
  try { data = JSON.parse(raw); }
  catch { data = {error:response.status===413?'request_too_large':'server_response_invalid'}; }
  if (!response.ok) throw new Error(data.error || `http_${response.status}`);
  return data;
}
function showMessage(node, message, error=false) { node.textContent=message; node.classList.toggle('error',error); }
function readableError(code) {
  return ({email_already_registered:'Этот email уже зарегистрирован.',invalid_credentials:'Неверный email или пароль.',invalid_email:'Проверь email.',username_2_to_40_password_min_10:'Имя: 2–40 символов, пароль: минимум 10.',already_voted:'Ты уже оценивал эту шутку.',joke_not_found:'Шутка не найдена.',comment_length_1_to_300:'Комментарий должен быть до 300 символов.',invalid_image:'Файл не распознан как JPG, PNG или WebP. Попробуй пересохранить изображение.',request_too_large:'Файл слишком большой для отправки. Уменьши его размер до 4 МБ.',http_413:'Сервер отклонил слишком большой файл. Уменьши изображение до 4 МБ.',invalid_request:'Сервер отклонил запрос. Проверь размер изображения и попробуй ещё раз.',server_response_invalid:'Сервер вернул некорректный ответ. Попробуй ещё раз.',internal_error:'Сервер не смог сохранить публикацию. Ошибка уже записана в журнал для диагностики.'})[code] || 'Не удалось выполнить действие. Попробуй ещё раз.';
}
function updateUser(user) {
  currentUser=user;
  $('#userLabel').textContent=user ? user.username : 'Гость';
  $('#authOpen').classList.toggle('hidden',!!user);
  $('#profileOpen').classList.toggle('hidden',!user);
  $('#logout').classList.toggle('hidden',!user);
  $('#authorHint').textContent=user ? `Автор: ${user.username}` : 'Автор: Николай';
}
async function loadMe() { try { const data=await api('/api/me'); updateUser(data.user); } catch { updateUser(null); } }
async function loadStats() {
  try { const s=await api('/api/stats'); $('#statJokes').textContent=s.jokes; $('#statVotes').textContent=s.votes; $('#statAverage').textContent=s.average ?? '—'; } catch {}
}
function addComment(list, text) { const p=document.createElement('p'); p.className='comment'; p.textContent=text; list.append(p); }
function renderJoke(joke) {
  const node=$('#jokeTemplate').content.firstElementChild.cloneNode(true);
  $('.author',node).textContent=joke.author;
  $('time',node).textContent=new Date(joke.createdAt*1000).toLocaleString('ru-RU',{dateStyle:'short',timeStyle:'short'});
  $('.joke-text',node).textContent=joke.text;
  if(joke.hasImage){const image=$('.joke-image',node);image.src='/api/jokes/'+joke.id+'/image';image.classList.remove('hidden');}
  $('.average',node).textContent=joke.average ?? '—';
  $('.vote-count',node).textContent=`${joke.votes} оценок`;
  const scores=$('.score-buttons',node);
  for(let n=1;n<=10;n++) { const b=document.createElement('button'); b.type='button'; b.textContent=n; b.disabled=joke.voted; b.addEventListener('click',async()=>{b.disabled=true;try{await api(`/api/jokes/${joke.id}/vote`,{method:'POST',body:JSON.stringify({score:n})});await refresh();}catch(e){showMessage($('.card-message',node),readableError(e.message),true);b.disabled=false;}});scores.append(b); }
  if(joke.voted) $('.rating-caption',node).textContent='ТЫ УЖЕ ОЦЕНИЛ';
  const comments=$('.comments-list',node); (joke.comments||[]).slice().reverse().forEach(c=>addComment(comments,c.text));
  $('.comment-form',node).addEventListener('submit',async e=>{e.preventDefault();const input=$('input',e.currentTarget);const text=input.value.trim();if(!text)return;const button=$('button',e.currentTarget);button.disabled=true;try{await api(`/api/jokes/${joke.id}/comments`,{method:'POST',body:JSON.stringify({text})});addComment(comments,text);input.value='';showMessage($('.card-message',node),'Комментарий добавлен.');}catch(err){showMessage($('.card-message',node),readableError(err.message),true);}finally{button.disabled=false;}});
  return node;
}
async function refresh() {
  feed.innerHTML='<div class="loading">Загружаем шутки…</div>';
  try { const data=await api('/api/jokes');feed.replaceChildren();if(!data.items.length){feed.innerHTML='<div class="loading">Пока шуток нет. Будь первым!</div>';return;}data.items.forEach(j=>feed.append(renderJoke(j)));await loadStats(); }
  catch(e){console.error('Feed loading failed:',e);const detail=e instanceof TypeError?'Не удалось связаться с сервером. Проверь подключение и попробуй снова.':`Ошибка загрузки ленты: ${readableError(e.message)}`;feed.replaceChildren();const box=document.createElement('div');box.className='loading';const message=document.createElement('p');message.textContent=detail;const retry=document.createElement('button');retry.type='button';retry.className='button button-quiet';retry.textContent='Повторить загрузку';retry.addEventListener('click',refresh);box.append(message,retry);feed.append(box);}
}
function setAuthMode(mode) {
  authMode=mode;const registering=mode==='register';
  $('#authTitle').textContent=registering?'Регистрация':'Войти';
  $('#authSubmit').textContent=registering?'Создать аккаунт':'Войти';
  $('#username').classList.toggle('hidden',!registering);$('#nameLabel').classList.toggle('hidden',!registering);
  $('#username').required=registering;$('#password').autocomplete=registering?'new-password':'current-password';
  $('#loginTab').classList.toggle('active',!registering);$('#registerTab').classList.toggle('active',registering);
  showMessage($('#authMessage'),'');
}
$('#authOpen').addEventListener('click',()=>{setAuthMode('login');authDialog.showModal();});
const profileDialog = $('#profileDialog');
$('#profileOpen').addEventListener('click',()=>{
  if(!currentUser)return;
  $('#profileId').textContent='ID аккаунта: '+currentUser.id;
  $('#profileUsername').value=currentUser.username || '';
  $('#profileEmail').value=currentUser.email || '';
  showMessage($('#profileMessage'),'');
  profileDialog.showModal();
});
$('#profileForm').addEventListener('submit',async e=>{
  e.preventDefault();
  const button=$('#profileSave');
  button.disabled=true;
  const payload={username:$('#profileUsername').value.trim(),email:$('#profileEmail').value.trim(),currentPassword:$('#profileCurrentPassword').value};
  try{
    const result=await api('/api/me',{method:'PATCH',body:JSON.stringify(payload)});
    updateUser(result.user);
    $('#profileCurrentPassword').value='';
    profileDialog.close();
    showMessage($('#composeMessage'),'Профиль обновлён.');
  }catch(err){
    const messages={authentication_required:'Сессия истекла. Войди снова.',email_already_registered:'Этот email уже используется.',invalid_email:'Проверь email.',current_password_required:'Для смены email введи текущий пароль.',invalid_current_password:'Текущий пароль неверный.',username_2_to_40:'Имя должно содержать от 2 до 40 символов.'};
    showMessage($('#profileMessage'),messages[err.message]||readableError(err.message),true);
  }finally{button.disabled=false;}
});
$('#loginTab').addEventListener('click',()=>setAuthMode('login'));
$('#registerTab').addEventListener('click',()=>setAuthMode('register'));
$('#authForm').addEventListener('submit',async e=>{e.preventDefault();const button=$('#authSubmit');button.disabled=true;const payload={email:$('#email').value.trim(),password:$('#password').value};if(authMode==='register')payload.username=$('#username').value.trim();try{const result=await api(authMode==='register'?'/api/register':'/api/login',{method:'POST',body:JSON.stringify(payload)});updateUser(result.user);authDialog.close();$('#authForm').reset();await refresh();}catch(err){showMessage($('#authMessage'),readableError(err.message),true);}finally{button.disabled=false;}});
$('#logout').addEventListener('click',async()=>{try{await api('/api/logout',{method:'POST',body:'{}'});updateUser(null);await refresh();}catch{}});
const jokeImageInput=$('#jokeImage');
const imagePreview=$('#imagePreview');
let previewUrl=null;
jokeImageInput.addEventListener('change',()=>{
  if(previewUrl)URL.revokeObjectURL(previewUrl);
  previewUrl=null;imagePreview.classList.add('hidden');imagePreview.removeAttribute('src');
  const file=jokeImageInput.files[0];if(!file)return;
  if(!['image/jpeg','image/png','image/webp'].includes(file.type)||file.size>4*1024*1024){jokeImageInput.value='';showMessage($('#composeMessage'),'Выбери JPG, PNG или WebP до 4 МБ.',true);return;}
  previewUrl=URL.createObjectURL(file);imagePreview.src=previewUrl;imagePreview.classList.remove('hidden');showMessage($('#composeMessage'),'');
});
function fileAsBase64(file){return new Promise((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>resolve(String(reader.result).split(',',2)[1]);reader.onerror=()=>reject(new Error('image_read_failed'));reader.readAsDataURL(file);});}
$('#jokeForm').addEventListener('submit',async e=>{
  e.preventDefault();const button=$('button[type="submit"]',e.currentTarget);button.disabled=true;
  try{
    const file=jokeImageInput.files[0],payload={text:$('#jokeText').value};
    if(file){payload.imageData=await fileAsBase64(file);payload.imageType=file.type;}
    await api('/api/jokes',{method:'POST',body:JSON.stringify(payload)});
    $('#jokeText').value='';jokeImageInput.value='';
    if(previewUrl)URL.revokeObjectURL(previewUrl);previewUrl=null;imagePreview.removeAttribute('src');imagePreview.classList.add('hidden');
    showMessage($('#composeMessage'),'Публикация добавлена.');await refresh();
  }catch(err){showMessage($('#composeMessage'),err.message==='invalid_image'?'Изображение не прошло проверку. Выбери JPG, PNG или WebP до 4 МБ.':readableError(err.message),true);}
  finally{button.disabled=false;}
});
$('#refresh').addEventListener('click',refresh);
(async()=>{await loadMe();await refresh();await setupPush();})();
