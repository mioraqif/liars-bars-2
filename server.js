import express from "express";
import { createServer } from "http";
import { Server } from "socket.io";

const app = express();
const httpServer = createServer(app);
const io = new Server(httpServer, { cors: { origin: "*" } });

app.use(express.static("public"));

const RANKS = ["A","K","Q"];
const JOKER = "J";
const MAX_HAND = 5;

function makeDeck() {
  const deck = [];
  for (let r of ["A","K","Q"]) {
    for (let i=0;i<6;i++) deck.push({rank:r, id:`${r}${i}`});
  }
  for (let j=0;j<2;j++) deck.push({rank:JOKER, id:`J${j}`});
  // shuffle
  for (let i = deck.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [deck[i], deck[j]] = [deck[j], deck[i]];
  }
  return deck;
}

function draw(deck) {
  return deck.pop();
}

const rooms = new Map();
// room structure: {
//   code, players: [{id, name, hand:[], lives:2, connected:true}], turnIdx:0,
//   deck:[], pile:[], tableRank:"A", lastPlay:{playerId, cards:[], declaredCount},
//   started:false, penalties: Map(playerId=>number)
// }

function getPublicRoomState(room, viewerId) {
  return {
    code: room.code,
    started: room.started,
    tableRank: room.tableRank,
    turnPlayerId: room.players[room.turnIdx]?.id,
    players: room.players.map(p => ({ lastPlayCount: (room.lastPlay && room.lastPlay.playerId===p.id) ? room.lastPlay.cards.length : null,
      id: p.id, name: p.name, connected: p.connected,
      handCount: p.hand.length, lives: p.lives, penalties: room.penalties.get(p.id) || 0
    })),
    you: {
      id: viewerId,
      hand: room.players.find(p=>p.id===viewerId)?.hand || []
    },
    pileCount: room.pile.length,
    lastPlay: room.lastPlay ? { playerId: room.lastPlay.playerId, declaredCount: room.lastPlay.declaredCount } : null
  };
}

function nextTurn(room) {
  const n = room.players.length;
  for (let i=1;i<=n;i++) {
    const idx = (room.turnIdx + i) % n;
    const p = room.players[idx];
    if (p.hand.length>0) { room.turnIdx = idx; return; }
  }
  // everyone out of cards? start new round
  startRound(room);
}

function startRound(room) {
  room.deck = makeDeck();
  room.pile = [];
  room.lastPlay = null;
  room.tableRank = RANKS[Math.floor(Math.random()*RANKS.length)];
  // deal to players to MAX_HAND
  for (const p of room.players) {
    p.hand = [];
    for (let i=0;i<MAX_HAND;i++) {
      p.hand.push(draw(room.deck));
    }
  }
  room.turnIdx = 0;
  io.to(room.code).emit("state", getPublicRoomState(room, null));
}

function ensureRoom(code) {
  if (!rooms.has(code)) {
    rooms.set(code, {
      code,
      players: [],
      turnIdx: 0,
      deck: [], pile: [], tableRank: "A", lastPlay: null,
      started: false,
      penalties: new Map()
    });
  }
  return rooms.get(code);
}

io.on("connection", (socket) => {
  socket.on("createRoom", ({name}) => {
    const code = Math.random().toString(36).slice(2,6).toUpperCase();
    const room = ensureRoom(code);
    room.players.push({ id: socket.id, name: name?.trim()||"Player", hand: [], lives: 2, connected: true });
    socket.join(code);
    socket.data.roomCode = code;
    socket.data.name = name;
    io.to(socket.id).emit("joined", { code });
    io.to(code).emit("state", getPublicRoomState(room, socket.id));
  });

  socket.on("joinRoom", ({code, name}) => {
    const codeUp = (code||"").trim().toUpperCase();
    const room = ensureRoom(codeUp);
    if (room.started) {
      io.to(socket.id).emit("errorMsg", "Game already started.");
      return;
    }
    if (room.players.length >= 4) {
      io.to(socket.id).emit("errorMsg", "Room is full (max 4).");
      return;
    }
    room.players.push({ id: socket.id, name: name?.trim()||"Player", hand: [], lives: 2, connected: true });
    socket.join(codeUp);
    socket.data.roomCode = codeUp;
    socket.data.name = name;
    io.to(socket.id).emit("joined", { code: codeUp });
    io.to(codeUp).emit("state", getPublicRoomState(room, socket.id));
  });

  socket.on("startGame", () => {
    const code = socket.data.roomCode;
    if (!code) return;
    const room = rooms.get(code);
    if (!room) return;
    if (room.players.length < 2) {
      io.to(socket.id).emit("errorMsg", "Need at least 2 players.");
      return;
    }
    room.started = true;
    startRound(room);
  });

  socket.on("playCards", ({cardIds, declaredCount}) => {
    const code = socket.data.roomCode;
    const room = rooms.get(code);
    if (!room || !room.started) return;
    const current = room.players[room.turnIdx];
    if (!current || current.id !== socket.id) {
      io.to(socket.id).emit("errorMsg", "Not your turn.");
      return;
    }
    if (!Array.isArray(cardIds) || cardIds.length===0 || cardIds.length>3) {
      io.to(socket.id).emit("errorMsg", "You must play 1-3 cards.");
      return;
    }
    // remove from hand if present
    const hand = current.hand;
    const toPlay = [];
    for (const cid of cardIds) {
      const idx = hand.findIndex(c => c.id===cid);
      if (idx===-1) { io.to(socket.id).emit("errorMsg", "Card not in hand."); return; }
      toPlay.push(hand[idx]);
    }
    // actually remove
    for (const cid of cardIds) {
      const idx = hand.findIndex(c => c.id===cid);
      hand.splice(idx,1);
    }
    room.pile.push(...toPlay);
    room.lastPlay = { playerId: socket.id, cards: toPlay, declaredCount: Math.min(declaredCount||toPlay.length, toPlay.length) };
    nextTurn(room);
    // update everyone (hide hands except for self)
    for (const p of room.players) {
      io.to(p.id).emit("state", getPublicRoomState(room, p.id));
    }
  });

  socket.on("callLiar", () => {
    const code = socket.data.roomCode;
    const room = rooms.get(code);
    if (!room || !room.started) return;
    if (!room.lastPlay) { io.to(socket.id).emit("errorMsg", "No play to challenge yet."); return; }

    // determine outcome: were all lastPlay cards either tableRank or joker?
    const truthful = room.lastPlay.cards.every(c => c.rank===room.tableRank || c.rank===JOKER);
    const liarId = truthful ? socket.id : room.lastPlay.playerId; // challenger loses if truthful, else last player loses
    const winnerId = truthful ? room.lastPlay.playerId : socket.id;

    const penalties = room.penalties;
    penalties.set(liarId, (penalties.get(liarId)||0)+1);

    // Reveal result
    io.to(room.code).emit("reveal", {
      lastPlay: { playerId: room.lastPlay.playerId, cards: room.lastPlay.cards, declaredCount: room.lastPlay.declaredCount },
      truthful, loserId: liarId, winnerId
    });

    // start a fresh round
    startRound(room);
  });

  socket.on("drawToFive", () => {
    const code = socket.data.roomCode;
    const room = rooms.get(code);
    if (!room || !room.started) return;
    const player = room.players.find(p=>p.id===socket.id);
    if (!player) return;
    while (player.hand.length < MAX_HAND && room.deck.length>0) {
      player.hand.push(draw(room.deck));
    }
    io.to(socket.id).emit("state", getPublicRoomState(room, socket.id));
  });

  socket.on("disconnect", () => {
    const code = socket.data.roomCode;
    if (!code) return;
    const room = rooms.get(code);
    if (!room) return;
    const p = room.players.find(p=>p.id===socket.id);
    if (p) p.connected = false;
    io.to(code).emit("state", getPublicRoomState(room, null));
  });
});

const PORT = process.env.PORT || 3000;
httpServer.listen(PORT, () => {
  console.log("Liar's Bars server running on http://localhost:"+PORT);
});
