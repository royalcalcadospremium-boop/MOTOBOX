const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const { WebcastPushConnection } = require('tiktok-live-connector');
const path = require('path');

const app = express();
const server = http.createServer(app);
const io = new Server(server);

app.use(express.static(path.join(__dirname, 'public')));
app.use(express.json());

let tiktokConnection = null;
let isConnected = false;
let currentUsername = '';
let currentPlatform = '';

let moderationSettings = {
  blockedWords: [],
  blockedUsers: [],
  allowOnlyFollowers: false,
  maxCommentLength: 200,
  readGifts: true,
  readFollows: true,
  readShares: true
};

let stats = {
  viewerCount: 0,
  likeCount: 0,
  commentCount: 0,
  giftCount: 0,
  followCount: 0
};

function passesModeration(comment, uniqueId, userId, isFollower) {
  const lower = (comment || '').toLowerCase().trim();

  if (!lower) return { pass: false, reason: 'Vazio' };

  if (moderationSettings.blockedUsers.includes(uniqueId) ||
      moderationSettings.blockedUsers.includes(userId)) {
    return { pass: false, reason: 'Usuário bloqueado' };
  }

  for (const word of moderationSettings.blockedWords) {
    if (word && lower.includes(word.toLowerCase())) {
      return { pass: false, reason: `Palavra bloqueada: "${word}"` };
    }
  }

  if (comment.length > moderationSettings.maxCommentLength) {
    return { pass: false, reason: 'Comentário muito longo' };
  }

  if (moderationSettings.allowOnlyFollowers && !isFollower) {
    return { pass: false, reason: 'Apenas seguidores' };
  }

  return { pass: true };
}

function disconnectTikTok() {
  if (tiktokConnection) {
    try { tiktokConnection.disconnect(); } catch (_) {}
    tiktokConnection = null;
  }
  isConnected = false;
  currentUsername = '';
  currentPlatform = '';
  stats = { viewerCount: 0, likeCount: 0, commentCount: 0, giftCount: 0, followCount: 0 };
}

io.on('connection', (socket) => {
  socket.emit('state', {
    isConnected,
    username: currentUsername,
    platform: currentPlatform,
    moderation: moderationSettings,
    stats
  });

  socket.on('connect-tiktok', async ({ username }) => {
    if (!username) return socket.emit('error-msg', 'Informe o @usuário do TikTok');

    disconnectTikTok();

    const cleanUser = username.replace(/^@/, '').trim();

    try {
      tiktokConnection = new WebcastPushConnection('@' + cleanUser, {
        processInitialData: false,
        enableExtendedGiftInfo: true,
        requestPollingIntervalMs: 2000
      });

      tiktokConnection.on('chat', (data) => {
        const mod = passesModeration(
          data.comment,
          data.uniqueId,
          data.userId,
          data.isSubscriber || data.isFollower
        );
        stats.commentCount++;
        io.emit('chat', {
          id: `${Date.now()}-${Math.random()}`,
          uniqueId: data.uniqueId,
          nickname: data.nickname,
          comment: data.comment,
          avatar: data.profilePictureUrl || null,
          isFollower: data.isSubscriber || data.isFollower,
          allowed: mod.pass,
          reason: mod.reason || null,
          timestamp: Date.now()
        });
        io.emit('stats-update', stats);
      });

      tiktokConnection.on('gift', (data) => {
        stats.giftCount++;
        io.emit('gift', {
          uniqueId: data.uniqueId,
          nickname: data.nickname,
          avatar: data.profilePictureUrl || null,
          giftName: data.giftName,
          giftCount: data.repeatCount || 1,
          diamondCount: data.diamondCount || 0,
          timestamp: Date.now()
        });
        io.emit('stats-update', stats);
      });

      tiktokConnection.on('follow', (data) => {
        stats.followCount++;
        io.emit('follow', {
          uniqueId: data.uniqueId,
          nickname: data.nickname,
          avatar: data.profilePictureUrl || null,
          timestamp: Date.now()
        });
        io.emit('stats-update', stats);
      });

      tiktokConnection.on('share', (data) => {
        io.emit('share', {
          uniqueId: data.uniqueId,
          nickname: data.nickname,
          timestamp: Date.now()
        });
      });

      tiktokConnection.on('like', (data) => {
        if (data.totalLikeCount) stats.likeCount = data.totalLikeCount;
        else stats.likeCount += (data.likeCount || 0);
        io.emit('stats-update', stats);
      });

      tiktokConnection.on('roomUser', (data) => {
        if (data.viewerCount !== undefined) stats.viewerCount = data.viewerCount;
        io.emit('stats-update', stats);
      });

      tiktokConnection.on('disconnected', () => {
        isConnected = false;
        io.emit('platform-disconnected', { reason: 'Live encerrada ou conexão perdida' });
      });

      tiktokConnection.on('error', (err) => {
        io.emit('error-msg', `Erro TikTok: ${err.message || err}`);
      });

      const state = await tiktokConnection.connect();
      isConnected = true;
      currentUsername = '@' + cleanUser;
      currentPlatform = 'tiktok';
      if (state.viewerCount) stats.viewerCount = state.viewerCount;

      io.emit('platform-connected', {
        platform: 'tiktok',
        username: currentUsername,
        roomId: state.roomId || '',
        viewerCount: state.viewerCount || 0
      });

    } catch (err) {
      disconnectTikTok();
      socket.emit('error-msg', `Falha ao conectar: ${err.message || err}`);
    }
  });

  socket.on('disconnect-platform', () => {
    disconnectTikTok();
    io.emit('platform-disconnected', { reason: 'Desconectado manualmente' });
  });

  socket.on('update-moderation', (newSettings) => {
    moderationSettings = { ...moderationSettings, ...newSettings };
    io.emit('moderation-updated', moderationSettings);
  });

  socket.on('block-user', ({ uniqueId }) => {
    if (uniqueId && !moderationSettings.blockedUsers.includes(uniqueId)) {
      moderationSettings.blockedUsers.push(uniqueId);
      io.emit('moderation-updated', moderationSettings);
    }
  });

  socket.on('unblock-user', ({ uniqueId }) => {
    moderationSettings.blockedUsers = moderationSettings.blockedUsers.filter(u => u !== uniqueId);
    io.emit('moderation-updated', moderationSettings);
  });

  socket.on('add-blocked-word', ({ word }) => {
    const w = (word || '').trim().toLowerCase();
    if (w && !moderationSettings.blockedWords.includes(w)) {
      moderationSettings.blockedWords.push(w);
      io.emit('moderation-updated', moderationSettings);
    }
  });

  socket.on('remove-blocked-word', ({ word }) => {
    moderationSettings.blockedWords = moderationSettings.blockedWords.filter(w => w !== word);
    io.emit('moderation-updated', moderationSettings);
  });
});

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => {
  console.log(`\n🎵 TikFinity Live Moderador rodando em http://localhost:${PORT}\n`);
});
