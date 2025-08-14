const socket = io();
const $ = sel => document.querySelector(sel);
const $$ = sel => Array.from(document.querySelectorAll(sel));

const lobby = $("#lobby");
const game = $("#game");
const nameInp = $("#name");
const roomInp = $("#room");
const createBtn = $("#createBtn");
const joinBtn = $("#joinBtn");
const startBtn = $("#startBtn");
const playBtn = $("#playBtn");
const liarBtn = $("#liarBtn");
const drawBtn = $("#drawBtn");

const roomCodeEl = $("#roomCode");
const tableRankEl = $("#tableRank");
const turnNameEl = $("#turnName");
const pileCountEl = $("#pileCount");
const handEl = $("#hand");
const playersEl = $("#players");
const declaredCountEl = $("#declaredCount");
const logEl = $("#log");

let YOU = { id: null, hand: [] };
let ROOM = null;

function log(msg) {
  const el = document.createElement("div");
  el.textContent = `[${new Date().toLocaleTimeString()}] ${msg}`;
  logEl.prepend(el);
}

createBtn.onclick = () => {
  socket.emit("createRoom", { name: nameInp.value });
};
joinBtn.onclick = () => {
  socket.emit("joinRoom", { code: roomInp.value, name: nameInp.value });
};

startBtn.onclick = () => socket.emit("startGame");
liarBtn.onclick = () => socket.emit("callLiar");
drawBtn.onclick = () => socket.emit("drawToFive");

playBtn.onclick = () => {
  const selected = $$(".cardlet.selected").map(c => c.dataset.id);
  const declaredCount = Math.max(1, Math.min(3, parseInt(declaredCountEl.value||"1")));
  if (selected.length === 0) {
    alert("Select 1-3 cards to play.");
    return;
  }
  socket.emit("playCards", { cardIds: selected, declaredCount });
};

socket.on("joined", ({code}) => {
  lobby.classList.add("hidden");
  game.classList.remove("hidden");
  roomCodeEl.textContent = code;
  roomInp.value = code;
  log(`Joined room ${code}.`);
});

socket.on("errorMsg", (m) => {
  alert(m);
});

socket.on("reveal", ({lastPlay, truthful, loserId, winnerId}) => {
  const who = id => (ROOM.players.find(p=>p.id===id)?.name || "Someone");
  const ranks = lastPlay.cards.map(c=>c.rank).join(",");
  log(`${who(lastPlay.playerId)} played [${ranks}] on ${ROOM.tableRank}'s Table and declared ${lastPlay.declaredCount}. Truthful? ${truthful ? "YES" : "NO"} — ${who(loserId)} loses the challenge.`);
});

socket.on("state", (st) => {
  ROOM = st;
  YOU.id = YOU.id || st.you.id || YOU.id;
  YOU.hand = st.you.hand || [];
  roomCodeEl.textContent = st.code;
  tableRankEl.textContent = `${st.tableRank}'s Table`;
  turnNameEl.textContent = st.players.find(p=>p.id===st.turnPlayerId)?.name || "-";
  pileCountEl.textContent = st.pileCount;

  // Render players
  playersEl.innerHTML = "";
  for (const p of st.players) {
    const div = document.createElement("div");
    div.className = "player";
    div.innerHTML = `
      <div class="name">${p.name} ${p.id===YOU.id ? "(You)" : ""}</div>
      <div class="sub">Hand: ${p.handCount} • Penalty: ${p.penalties} • ${p.connected? "🟢" : "⚫"} • Last put: ${p.lastPlayCount ?? "-"} cards</div>
    `;
    playersEl.appendChild(div);
  }

  // Render hand
  handEl.innerHTML = "";
  for (const c of YOU.hand) {
    const card = document.createElement("div");
    card.className = "cardlet rank-"+c.rank;
    if (c.rank==="J") card.classList.add("joker");
    card.dataset.id = c.id;
    card.innerHTML = `<div class="tiny">${c.id}</div>${c.rank}`;
    card.onclick = () => card.classList.toggle("selected");
    handEl.appendChild(card);
  }
});
