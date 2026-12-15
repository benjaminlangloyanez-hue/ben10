'use strict';

const path = require('node:path');
const http = require('node:http');
const crypto = require('node:crypto');
const express = require('express');
const { Server } = require('socket.io');
const {
  startHand,
  applyPlayerAction,
  publicRoom,
  privatePlayer
} = require('./engine');

const PORT = Number(process.env.PORT || 10000);
const HOST = '0.0.0.0';
const MAX_PLAYERS = 9;
const ROOM_TTL_MS = 12 * 60 * 60 * 1000;
const ACTION_TIME_MS = 30 * 1000;
const AVATARS = ['🦊', '🐺', '🐼', '🐸', '🦁', '🐯', '🐵', '🐧', '🦄', '🐲', '🥷', '👽', '🐙', '🦈', '🦉', '🐻'];

const app = express();
app.disable('x-powered-by');
app.use(express.static(path.join(__dirname, 'public'), { extensions: ['html'] }));
app.get('/health', (_req, res) => res.status(200).json({ ok: true, service: 'felt-online', rooms: rooms.size }));
app.get('*', (_req, res) => res.sendFile(path.join(__dirname, 'public', 'index.html')));

const server = http.createServer(app);
const io = new Server(server, {
  pingInterval: 25000,
  pingTimeout: 20000,
  maxHttpBufferSize: 150000,
  serveClient: true
});

const rooms = new Map();

function randomCode() {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let code;
  do {
    let suffix = '';
    for (let i = 0; i < 5; i += 1) suffix += alphabet[crypto.randomInt(0, alphabet.length)];
    code = `FELT-${suffix}`;
  } while (rooms.has(code));
  return code;
}

function cleanName(value) {
  const name = String(value || '').replace(/[<>\u0000-\u001f]/g, '').trim().slice(0, 18);
  if (!name) throw new Error('Skriv inn et spillernavn.');
  return name;
}

function cleanAvatar(value) {
  if (AVATARS.includes(value)) return value;
  if (typeof value === 'string' && value.length <= 120000 && /^data:image\/webp;base64,[A-Za-z0-9+/]+=*$/.test(value)) return value;
  return AVATARS[0];
}

function makePlayer({ name, avatar, stack, host = false }) {
  return {
    id: crypto.randomUUID(),
    sessionToken: crypto.randomBytes(24).toString('base64url'),
    socketId: null,
    name: cleanName(name),
    avatar: cleanAvatar(avatar),
    stack,
    connected: true,
    isHost: host,
    inHand: false,
    folded: false,
    allIn: false,
    streetBet: 0,
    totalBet: 0,
    acted: false,
    raiseLocked: false,
    hand: [],
    won: 0
  };
}

function findRoom(code) {
  const normalized = String(code || '').trim().toUpperCase().replace(/\s+/g, '');
  const room = rooms.get(normalized);
  if (!room) throw new Error('Fant ikke bordet. Kontroller romkoden.');
  return room;
}

function attachPlayer(socket, room, player) {
  socket.join(room.code);
  socket.data.roomCode = room.code;
  socket.data.playerId = player.id;
  player.socketId = socket.id;
  player.connected = true;
  room.updatedAt = Date.now();
}

const NEXT_HAND_DELAY_MS = 5 * 1000;

function armTurnClock(room) {
  const playing = room.status === 'playing' && !room.handOver && room.turnPlayerId;
  room.turnDeadlineAt = playing ? Date.now() + ACTION_TIME_MS : null;
  const readyPlayers = room.players.filter((player) => player.connected && player.stack > 0).length;
  room.nextHandAt = room.handOver && room.status === 'hand-over' && readyPlayers >= 2
    ? Date.now() + NEXT_HAND_DELAY_MS
    : null;
}

function publishRoom(room) {
  const snapshot = publicRoom(room);
  io.to(room.code).emit('room:update', snapshot);
  for (const socket of io.sockets.sockets.values()) {
    if (socket.data.roomCode !== room.code || !socket.data.playerId) continue;
    socket.emit('private:update', privatePlayer(room, socket.data.playerId));
  }
}

function acknowledge(ack, data) {
  if (typeof ack === 'function') ack(data);
}

function success(socket, ack, room, player) {
  acknowledge(ack, {
    ok: true,
    roomCode: room.code,
    playerId: player.id,
    sessionToken: player.sessionToken,
    isHost: room.hostId === player.id
  });
  publishRoom(room);
}

function fail(ack, error) {
  acknowledge(ack, { ok: false, error: error instanceof Error ? error.message : 'Noe gikk galt.' });
}

io.on('connection', (socket) => {
  socket.on('create-room', (payload = {}, ack) => {
    try {
      const smallBlind = Math.floor(Number(payload.smallBlind ?? 5));
      const bigBlind = Math.floor(Number(payload.bigBlind ?? 10));
      const startingStack = Math.floor(Number(payload.startingStack ?? 1000));
      if (!Number.isSafeInteger(smallBlind) || smallBlind < 1 || smallBlind > 100000) throw new Error('Small blind må være mellom 1 og 100 000.');
      if (!Number.isSafeInteger(bigBlind) || bigBlind <= smallBlind || bigBlind > 200000) throw new Error('Big blind må være høyere enn small blind.');
      if (!Number.isSafeInteger(startingStack) || startingStack < bigBlind * 10 || startingStack > 10000000) throw new Error('Startstack må være minst 10 big blinds.');

      const code = randomCode();
      const host = makePlayer({ name: payload.name, avatar: payload.avatar, stack: startingStack, host: true });
      const room = {
        code,
        name: `${host.name}s bord`,
        hostId: host.id,
        players: [host],
        config: { smallBlind, bigBlind, startingStack, maxPlayers: MAX_PLAYERS },
        status: 'lobby',
        createdAt: Date.now(),
        updatedAt: Date.now(),
        deck: [],
        board: [],
        history: [],
        lastWinners: [],
        handNo: 0,
        dealerIndex: -1,
        smallBlindIndex: -1,
        bigBlindIndex: -1,
        turnIndex: -1,
        turnPlayerId: null,
        turnDeadlineAt: null,
        nextHandAt: null,
        currentBet: 0,
        minRaise: bigBlind,
        round: 'lobby',
        handOver: true,
        showdown: false,
        tableMessage: 'Venter på venner…'
      };
      rooms.set(code, room);
      attachPlayer(socket, room, host);
      success(socket, ack, room, host);
    } catch (error) {
      fail(ack, error);
    }
  });

  socket.on('join-room', (payload = {}, ack) => {
    try {
      const room = findRoom(payload.code);
      const token = String(payload.sessionToken || '');
      let player = token ? room.players.find((p) => p.sessionToken === token) : null;

      if (!player) {
        if (room.status === 'playing' && !room.handOver) throw new Error('Hånden er i gang. Bli med etter at den er ferdig.');
        if (room.players.length >= MAX_PLAYERS) throw new Error('Bordet er fullt (maks 9 spillere).');
        player = makePlayer({ name: payload.name, avatar: payload.avatar, stack: room.config.startingStack });
        room.players.push(player);
      } else if (player.socketId && player.socketId !== socket.id) {
        const previous = io.sockets.sockets.get(player.socketId);
        player.socketId = null;
        if (previous) previous.disconnect(true);
      }

      attachPlayer(socket, room, player);
      if (room.handOver) armTurnClock(room);
      success(socket, ack, room, player);
    } catch (error) {
      fail(ack, error);
    }
  });

  socket.on('start-hand', (_payload = {}, ack) => {
    try {
      const room = findRoom(socket.data.roomCode);
      if (socket.data.playerId !== room.hostId) throw new Error('Bare verten kan starte neste hånd.');
      startHand(room);
      armTurnClock(room);
      room.updatedAt = Date.now();
      acknowledge(ack, { ok: true });
      publishRoom(room);
    } catch (error) {
      fail(ack, error);
    }
  });

  socket.on('player-action', (payload = {}, ack) => {
    try {
      const room = findRoom(socket.data.roomCode);
      const player = room.players.find((p) => p.id === socket.data.playerId);
      if (!player || player.socketId !== socket.id) throw new Error('Spillerøkten er ikke lenger aktiv. Koble til på nytt.');
      applyPlayerAction(room, player.id, payload);
      armTurnClock(room);
      room.updatedAt = Date.now();
      acknowledge(ack, { ok: true });
      publishRoom(room);
    } catch (error) {
      fail(ack, error);
    }
  });

  socket.on('leave-room', (_payload = {}, ack) => {
    try {
      const room = findRoom(socket.data.roomCode);
      if (room.status === 'playing' && !room.handOver) throw new Error('Du kan forlate bordet når hånden er ferdig.');
      const leavingPlayerId = socket.data.playerId;
      const oldDealerId = room.players[room.dealerIndex]?.id || null;
      const index = room.players.findIndex((p) => p.id === leavingPlayerId);
      if (index >= 0) room.players.splice(index, 1);
      socket.leave(room.code);
      socket.data.roomCode = null;
      socket.data.playerId = null;
      if (!room.players.length) rooms.delete(room.code);
      else {
        if (room.hostId === leavingPlayerId) room.hostId = room.players.find((p) => p.connected)?.id || room.players[0].id;
        room.dealerIndex = oldDealerId && room.players.some((p) => p.id === oldDealerId)
          ? room.players.findIndex((p) => p.id === oldDealerId)
          : Math.max(-1, index - 1);
        room.smallBlindIndex = -1; room.bigBlindIndex = -1;
        room.updatedAt = Date.now();
        publishRoom(room);
      }
      acknowledge(ack, { ok: true });
    } catch (error) {
      fail(ack, error);
    }
  });

  socket.on('disconnect', () => {
    const room = rooms.get(socket.data.roomCode);
    if (!room) return;
    const player = room.players.find((p) => p.id === socket.data.playerId);
    if (player && player.socketId === socket.id) {
      player.connected = false;
      player.socketId = null;
      room.updatedAt = Date.now();
      publishRoom(room);
    }
  });
});

// Server-authoritative 30-second action clock. Check when free; fold when facing a bet.
setInterval(() => {
  const now = Date.now();
  for (const room of rooms.values()) {
    if (room.handOver && room.nextHandAt && room.nextHandAt <= now) {
      room.nextHandAt = null;
      const readyPlayers = room.players.filter((player) => player.connected && player.stack > 0).length;
      if (readyPlayers >= 2) {
        try {
          startHand(room);
          room.updatedAt = now;
          armTurnClock(room);
          publishRoom(room);
        } catch (error) {
          console.error('Automatic next hand failed:', error.message);
          armTurnClock(room);
          publishRoom(room);
        }
      } else {
        armTurnClock(room);
        publishRoom(room);
      }
      continue;
    }

    if (!room.turnDeadlineAt || room.turnDeadlineAt > now || room.handOver || !room.turnPlayerId) continue;
    const player = room.players.find((p) => p.id === room.turnPlayerId);
    room.turnDeadlineAt = null;
    if (!player || !player.inHand || player.folded || player.allIn) { armTurnClock(room); continue; }
    try {
      const toCall = Math.max(0, room.currentBet - player.streetBet);
      applyPlayerAction(room, player.id, { type: toCall > 0 ? 'fold' : 'check-call' });
      room.tableMessage = toCall > 0 ? player.name + ' gikk tom for tid og folder' : player.name + ' gikk tom for tid og checker';
      room.updatedAt = now;
      armTurnClock(room);
      publishRoom(room);
    } catch (error) {
      console.error('Action timeout failed:', error.message);
      armTurnClock(room);
    }
  }
}, 200).unref();

// In-memory rooms are intentionally scoped to this single-instance prototype.
// Remove abandoned rooms so an idle test server does not accumulate stale state.
setInterval(() => {
  const cutoff = Date.now() - ROOM_TTL_MS;
  for (const [code, room] of rooms.entries()) {
    if (room.updatedAt < cutoff) rooms.delete(code);
  }
}, 30 * 60 * 1000).unref();

server.listen(PORT, HOST, () => {
  console.log(`Felt Online listening on ${HOST}:${PORT}`);
});
