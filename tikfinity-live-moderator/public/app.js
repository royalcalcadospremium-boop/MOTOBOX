/* ==============================
   TikFinity Live Moderador — App
   ============================== */

const socket = io();

// ===== STATE =====
let ttsEnabled = false;
let autoScroll = true;
let showBlocked = false;
let ttsQueue = [];
let isSpeaking = false;
let currentSpeaking = null;
let voices = [];
let selectedVoice = null;
let totalComments = 0;

// TTS settings
let ttsSettings = {
  rate: 1.0,
  pitch: 1.0,
  volume: 0.9,
  format: '{nome} disse: {mensagem}',
  readGifts: true,
  readFollows: true,
  readShares: true
};

// Moderation local copy
let moderation = {
  blockedWords: [],
  blockedUsers: [],
  allowOnlyFollowers: false,
  maxCommentLength: 200
};

// ===== DOM REFS =====
const $ = id => document.getElementById(id);
const $el = sel => document.querySelector(sel);

const statusDot      = $('statusDot');
const statusText     = $('statusText');
const headerStats    = $('headerStats');
const connectBtn     = $('connectBtn');
const connectBtnText = $('connectBtnText');
const commentFeed    = $('commentFeed');
const emptyState     = $('emptyState');
const commentBadge   = $('commentBadge');
const queueBadge     = $('queueBadge');
const queueList      = $('queueList');
const eventsList     = $('eventsList');
const notifArea      = $('notificationArea');
const ttsControls    = $('ttsControls');

// ===== PLATFORM TABS =====
let activePlatform = 'tiktok';

document.querySelectorAll('.ptab').forEach(tab => {
  tab.addEventListener('click', () => {
    document.querySelectorAll('.ptab').forEach(t => t.classList.remove('active'));
    document.querySelectorAll('.platform-content').forEach(c => c.classList.add('hidden'));
    tab.classList.add('active');
    activePlatform = tab.dataset.platform;
    $(`content-${activePlatform}`).classList.remove('hidden');
  });
});

// ===== CONNECTION =====
let isConnected = false;

connectBtn.addEventListener('click', () => {
  if (isConnected) {
    socket.emit('disconnect-platform');
  } else {
    const username = $('tiktokUsername').value.trim();
    if (!username) return showNotif('⚠️ Digite o @ do usuário', 'error');
    setStatus('connecting', 'Conectando...');
    connectBtnText.textContent = 'Conectando...';
    connectBtn.disabled = true;
    socket.emit('connect-tiktok', { username });
  }
});

$('tiktokUsername').addEventListener('keydown', e => {
  if (e.key === 'Enter') connectBtn.click();
});

// ===== SOCKET EVENTS =====
socket.on('state', (state) => {
  isConnected = state.isConnected;
  moderation = state.moderation || moderation;
  updateModerationUI();
  if (isConnected) {
    setStatus('connected', state.username);
    setConnectedUI(state.username);
  }
  updateStats(state.stats || {});
});

socket.on('platform-connected', (data) => {
  isConnected = true;
  setStatus('connected', data.username);
  setConnectedUI(data.username);
  addEvent('connected', null, `Conectado à live de ${data.username}`, data.viewerCount > 0 ? ` | 👁 ${data.viewerCount}` : '');
  showNotif(`✅ Conectado à live de ${data.username}`, 'connected');
  connectBtn.disabled = false;
});

socket.on('platform-disconnected', (data) => {
  isConnected = false;
  setStatus('disconnected', 'Desconectado');
  connectBtnText.textContent = 'Conectar';
  connectBtn.disabled = false;
  headerStats.style.display = 'none';
  addEvent('error', '🔌', data.reason || 'Desconectado');
  showNotif(`🔌 ${data.reason || 'Desconectado'}`, 'error');
});

socket.on('error-msg', (msg) => {
  setStatus('error', 'Erro');
  connectBtnText.textContent = 'Conectar';
  connectBtn.disabled = false;
  showNotif(`❌ ${msg}`, 'error');
  addEvent('error', '❌', msg);
});

socket.on('stats-update', updateStats);

socket.on('chat', (data) => {
  renderComment(data);
  if (ttsEnabled && data.allowed) {
    enqueueTTS(buildTTSText(data.nickname, data.comment));
  }
});

socket.on('gift', (data) => {
  const msg = `${data.nickname} enviou ${data.giftCount}x ${data.giftName}!`;
  addEvent('gift', '🎁', msg, `${data.diamondCount} 💎`);
  showNotif(`🎁 ${msg}`, 'gift', 3500);
  if (ttsEnabled && ttsSettings.readGifts) {
    enqueueTTS(`${data.nickname} enviou ${data.giftCount} ${data.giftName}!`);
  }
});

socket.on('follow', (data) => {
  addEvent('follow', '➕', `${data.nickname} começou a seguir!`);
  showNotif(`➕ ${data.nickname} está seguindo!`, 'follow', 2500);
  if (ttsEnabled && ttsSettings.readFollows) {
    enqueueTTS(`${data.nickname} começou a seguir!`);
  }
});

socket.on('share', (data) => {
  addEvent('share', '📤', `${data.nickname} compartilhou a live!`);
  if (ttsEnabled && ttsSettings.readShares) {
    enqueueTTS(`${data.nickname} compartilhou a live!`);
  }
});

socket.on('moderation-updated', (newMod) => {
  moderation = newMod;
  updateModerationUI();
});

// ===== UI HELPERS =====
function setStatus(state, text) {
  statusDot.className = 'status-dot ' + state;
  statusText.textContent = text;
}

function setConnectedUI(username) {
  connectBtnText.textContent = 'Desconectar';
  connectBtn.className = 'btn btn-disconnect';
  connectBtn.disabled = false;
  headerStats.style.display = 'flex';
}

function updateStats(s) {
  if (!s) return;
  if (s.viewerCount !== undefined) $('hViewers').textContent = fmt(s.viewerCount);
  if (s.likeCount !== undefined)   $('hLikes').textContent   = fmt(s.likeCount);
  if (s.commentCount !== undefined) $('hComments').textContent = fmt(s.commentCount);
  if (s.giftCount !== undefined)   $('hGifts').textContent   = fmt(s.giftCount);
}

function fmt(n) {
  if (n >= 1000000) return (n / 1000000).toFixed(1) + 'M';
  if (n >= 1000) return (n / 1000).toFixed(1) + 'K';
  return String(n);
}

function timeStr(ts) {
  const d = new Date(ts);
  return d.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
}

// ===== COMMENT RENDERING =====
function renderComment(data) {
  if (emptyState) emptyState.remove();

  if (data.blocked && !showBlocked) return;

  totalComments++;
  commentBadge.textContent = totalComments > 999 ? '999+' : totalComments;

  const card = document.createElement('div');
  card.className = `comment-card${!data.allowed ? ' blocked' : ''}`;
  card.dataset.uniqueId = data.uniqueId;

  const initials = (data.nickname || '?').slice(0, 2).toUpperCase();

  let avatarHTML = data.avatar
    ? `<img class="comment-avatar" src="${escHtml(data.avatar)}" alt="" onerror="this.style.display='none';this.nextElementSibling.style.display='flex'">`
    : '';
  avatarHTML += `<div class="comment-avatar-placeholder" style="${data.avatar ? 'display:none' : ''}">${escHtml(initials)}</div>`;

  const followerBadge = data.isFollower ? `<span class="badge-follower">Seguidor</span>` : '';
  const blockedBadge  = !data.allowed ? `<span class="badge-blocked-reason">${escHtml(data.reason || 'Bloqueado')}</span>` : '';

  card.innerHTML = `
    <div style="position:relative;flex-shrink:0">
      ${avatarHTML}
    </div>
    <div class="comment-body">
      <div class="comment-meta">
        <span class="comment-name">${escHtml(data.nickname)}</span>
        ${followerBadge}
        ${blockedBadge}
        <span class="comment-time">${timeStr(data.timestamp)}</span>
      </div>
      <div class="comment-text${!data.allowed ? ' blocked-text' : ''}">${escHtml(data.comment)}</div>
    </div>
    <div class="comment-actions">
      ${data.allowed ? `<button class="action-btn speak-btn" title="Falar este comentário">🔊</button>` : ''}
      <button class="action-btn block-btn" title="Bloquear usuário">🚫</button>
    </div>
  `;

  card.querySelector('.block-btn')?.addEventListener('click', () => blockUser(data.uniqueId, data.nickname));
  card.querySelector('.speak-btn')?.addEventListener('click', () => {
    enqueueTTS(buildTTSText(data.nickname, data.comment), true);
  });

  commentFeed.appendChild(card);

  if (autoScroll) {
    commentFeed.scrollTop = commentFeed.scrollHeight;
  }

  // Keep max 200 comments in DOM
  const cards = commentFeed.querySelectorAll('.comment-card');
  if (cards.length > 200) cards[0].remove();
}

function escHtml(str) {
  return String(str || '').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
}

// ===== EVENTS LOG =====
function addEvent(type, icon, text, detail) {
  const emptyEl = eventsList.querySelector('.empty-mini');
  if (emptyEl) emptyEl.remove();

  const item = document.createElement('div');
  item.className = `event-item event-${type}`;
  item.innerHTML = `
    <span class="event-icon">${icon || '•'}</span>
    <span class="event-text">${escHtml(text)}${detail ? `<span style="color:var(--text-dim)"> ${detail}</span>` : ''}</span>
    <span class="event-time">${new Date().toLocaleTimeString('pt-BR', {hour:'2-digit',minute:'2-digit'})}</span>
  `;

  eventsList.prepend(item);

  const items = eventsList.querySelectorAll('.event-item');
  if (items.length > 50) items[items.length - 1].remove();
}

// ===== NOTIFICATIONS =====
function showNotif(msg, type, duration = 3000) {
  const div = document.createElement('div');
  div.className = `notification notification-${type}`;
  div.textContent = msg;
  notifArea.appendChild(div);
  setTimeout(() => {
    div.style.opacity = '0';
    div.style.transform = 'translateX(20px)';
    div.style.transition = 'all 0.3s';
    setTimeout(() => div.remove(), 300);
  }, duration);
}

// ===== TTS =====
function loadVoices() {
  voices = speechSynthesis.getVoices();
  const sel = $('voiceSelect');
  sel.innerHTML = '';

  const ptVoices = voices.filter(v => v.lang.startsWith('pt'));
  const otherVoices = voices.filter(v => !v.lang.startsWith('pt'));

  if (ptVoices.length) {
    const grp = document.createElement('optgroup');
    grp.label = '🇧🇷 Português';
    ptVoices.forEach(v => {
      const opt = document.createElement('option');
      opt.value = v.name;
      opt.textContent = `${v.name} (${v.lang})`;
      grp.appendChild(opt);
    });
    sel.appendChild(grp);
  }

  if (otherVoices.length) {
    const grp = document.createElement('optgroup');
    grp.label = 'Outros idiomas';
    otherVoices.forEach(v => {
      const opt = document.createElement('option');
      opt.value = v.name;
      opt.textContent = `${v.name} (${v.lang})`;
      grp.appendChild(opt);
    });
    sel.appendChild(grp);
  }

  if (!sel.options.length) {
    sel.innerHTML = '<option value="">Nenhuma voz disponível</option>';
  }

  // Try to select a Portuguese voice by default
  const ptDefault = ptVoices.find(v => v.lang === 'pt-BR') || ptVoices[0];
  if (ptDefault) sel.value = ptDefault.name;
}

speechSynthesis.onvoiceschanged = loadVoices;
loadVoices();

function buildTTSText(name, message) {
  return ttsSettings.format
    .replace('{nome}', name || '')
    .replace('{mensagem}', message || '');
}

function enqueueTTS(text, priority = false) {
  if (!ttsEnabled) return;
  if (priority) {
    ttsQueue.unshift(text);
  } else {
    ttsQueue.push(text);
  }
  updateQueueUI();
  if (!isSpeaking) speakNext();
}

function speakNext() {
  if (!ttsQueue.length || isSpeaking) return;

  const text = ttsQueue.shift();
  updateQueueUI();

  const utter = new SpeechSynthesisUtterance(text);
  const voiceName = $('voiceSelect').value;
  const voice = voices.find(v => v.name === voiceName);
  if (voice) utter.voice = voice;

  utter.rate   = ttsSettings.rate;
  utter.pitch  = ttsSettings.pitch;
  utter.volume = ttsSettings.volume;

  isSpeaking = true;
  currentSpeaking = text;
  updateQueueUI();

  utter.onend = () => {
    isSpeaking = false;
    currentSpeaking = null;
    speakNext();
  };

  utter.onerror = () => {
    isSpeaking = false;
    currentSpeaking = null;
    speakNext();
  };

  speechSynthesis.speak(utter);
}

function updateQueueUI() {
  const total = ttsQueue.length + (isSpeaking ? 1 : 0);
  queueBadge.textContent = total;

  queueList.innerHTML = '';

  if (isSpeaking && currentSpeaking) {
    const item = document.createElement('div');
    item.className = 'queue-item speaking';
    item.textContent = '🔊 ' + currentSpeaking;
    queueList.appendChild(item);
  }

  ttsQueue.slice(0, 8).forEach(text => {
    const item = document.createElement('div');
    item.className = 'queue-item';
    item.textContent = text;
    queueList.appendChild(item);
  });

  if (!total) {
    queueList.innerHTML = '<div class="empty-mini">Fila vazia</div>';
  }
}

// TTS toggle
$('ttsEnabled').addEventListener('change', (e) => {
  ttsEnabled = e.target.checked;
  ttsControls.classList.toggle('active', ttsEnabled);
  if (!ttsEnabled) {
    speechSynthesis.cancel();
    ttsQueue = [];
    isSpeaking = false;
    updateQueueUI();
  }
});

// Sliders
$('ttsRate').addEventListener('input', (e) => {
  ttsSettings.rate = parseFloat(e.target.value);
  $('rateVal').textContent = ttsSettings.rate.toFixed(1) + 'x';
});

$('ttsPitch').addEventListener('input', (e) => {
  ttsSettings.pitch = parseFloat(e.target.value);
  $('pitchVal').textContent = ttsSettings.pitch.toFixed(1);
});

$('ttsVolume').addEventListener('input', (e) => {
  ttsSettings.volume = parseFloat(e.target.value);
  $('volumeVal').textContent = Math.round(ttsSettings.volume * 100) + '%';
});

$('ttsFormat').addEventListener('change', (e) => {
  ttsSettings.format = e.target.value || '{nome} disse: {mensagem}';
});

$('readGifts').addEventListener('change', e => {
  ttsSettings.readGifts = e.target.checked;
});
$('readFollows').addEventListener('change', e => {
  ttsSettings.readFollows = e.target.checked;
});
$('readShares').addEventListener('change', e => {
  ttsSettings.readShares = e.target.checked;
});

$('testTtsBtn').addEventListener('click', () => {
  const text = buildTTSText('Royal Calçados', 'Adorei o produto! Recomendo muito!');
  enqueueTTS(text, true);
});

$('stopTtsBtn').addEventListener('click', () => {
  speechSynthesis.cancel();
  ttsQueue = [];
  isSpeaking = false;
  currentSpeaking = null;
  updateQueueUI();
});

// ===== FEED CONTROLS =====
$('autoScroll').addEventListener('change', e => {
  autoScroll = e.target.checked;
});

$('showBlocked').addEventListener('change', e => {
  showBlocked = e.target.checked;
});

$('clearFeedBtn').addEventListener('click', () => {
  commentFeed.innerHTML = `
    <div class="empty-state" id="emptyState">
      <div class="empty-icon">🎵</div>
      <p>Feed limpo</p>
      <span>Novos comentários aparecerão aqui</span>
    </div>
  `;
  totalComments = 0;
  commentBadge.textContent = '0';
});

$('clearEventsBtn').addEventListener('click', () => {
  eventsList.innerHTML = '<div class="empty-mini">Nenhum evento ainda</div>';
});

// ===== MODERATION =====
$('addWordBtn').addEventListener('click', addBlockedWord);
$('newBlockedWord').addEventListener('keydown', e => {
  if (e.key === 'Enter') addBlockedWord();
});

function addBlockedWord() {
  const input = $('newBlockedWord');
  const word = input.value.trim().toLowerCase();
  if (!word) return;
  socket.emit('add-blocked-word', { word });
  input.value = '';
}

$('followersOnly').addEventListener('change', (e) => {
  socket.emit('update-moderation', { allowOnlyFollowers: e.target.checked });
});

$('maxLength').addEventListener('change', (e) => {
  const val = parseInt(e.target.value) || 200;
  socket.emit('update-moderation', { maxCommentLength: Math.max(20, Math.min(500, val)) });
});

function blockUser(uniqueId, nickname) {
  if (confirm(`Bloquear ${nickname} (${uniqueId}) desta live?`)) {
    socket.emit('block-user', { uniqueId });
    showNotif(`🚫 ${nickname} bloqueado`, 'error', 2000);
  }
}

function updateModerationUI() {
  // Blocked words
  const wordsEl = $('blockedWordsList');
  wordsEl.innerHTML = '';
  if (!moderation.blockedWords.length) {
    wordsEl.innerHTML = '<span class="empty-tags">Nenhuma palavra bloqueada</span>';
  } else {
    moderation.blockedWords.forEach(word => {
      const tag = document.createElement('span');
      tag.className = 'tag tag-word';
      tag.innerHTML = `${escHtml(word)} <button class="tag-remove" data-word="${escHtml(word)}" title="Remover">×</button>`;
      tag.querySelector('.tag-remove').addEventListener('click', () => {
        socket.emit('remove-blocked-word', { word });
      });
      wordsEl.appendChild(tag);
    });
  }

  // Blocked users
  const usersEl = $('blockedUsersList');
  usersEl.innerHTML = '';
  if (!moderation.blockedUsers.length) {
    usersEl.innerHTML = '<span class="empty-tags">Nenhum usuário bloqueado</span>';
  } else {
    moderation.blockedUsers.forEach(uid => {
      const tag = document.createElement('span');
      tag.className = 'tag tag-user';
      tag.innerHTML = `@${escHtml(uid)} <button class="tag-remove" data-uid="${escHtml(uid)}" title="Desbloquear">×</button>`;
      tag.querySelector('.tag-remove').addEventListener('click', () => {
        socket.emit('unblock-user', { uniqueId: uid });
      });
      usersEl.appendChild(tag);
    });
  }

  // Checkboxes
  $('followersOnly').checked = !!moderation.allowOnlyFollowers;
  $('maxLength').value = moderation.maxCommentLength || 200;
}

// ===== INIT =====
updateQueueUI();
