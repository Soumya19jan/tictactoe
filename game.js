/**
 * Tic-Tac-Toe – Online Multiplayer (PeerJS WebRTC)
 * ================================================
 * Flow:
 *  1. Player 1 enters name → clicks "Create Room" → gets a 6-char code
 *  2. Player 1 shares code with Player 2
 *  3. Player 2 enters name + code → clicks "Join"
 *  4. Connection established via WebRTC (PeerJS)
 *  5. Moves sync in real-time. Creator = X, Joiner = O
 *  6. Scores persist across rounds until someone leaves.
 *
 * Also supports joining via URL param: ?room=XXXXXX
 */

'use strict';

/* =============================================
   GAME STATE
   ============================================= */
const STATE = {
  board:          Array(9).fill(null),
  currentPlayer:  'X',
  gameOver:       false,
  players:        { X: 'Player 1', O: 'Player 2' },
  scores:         { X: 0, O: 0, draws: 0 },
  myRole:         null,   // 'X' or 'O' — which symbol THIS player controls
  myName:         '',
  opponentName:   '',
  roomCode:       '',
  isHost:         false,
  connected:      false,
  gameStarted:    false,  // true once both players are in the game screen
};

/* PeerJS references */
let peer = null;
let conn = null;

/* All 8 winning combos */
const WIN_COMBOS = [
  [0,1,2], [3,4,5], [6,7,8],
  [0,3,6], [1,4,7], [2,5,8],
  [0,4,8], [2,4,6],
];

/* Win line coordinates (3×3 SVG grid) */
const WIN_LINE_COORDS = {
  '012': { x1:0.5, y1:0.5, x2:2.5, y2:0.5 },
  '345': { x1:0.5, y1:1.5, x2:2.5, y2:1.5 },
  '678': { x1:0.5, y1:2.5, x2:2.5, y2:2.5 },
  '036': { x1:0.5, y1:0.5, x2:0.5, y2:2.5 },
  '147': { x1:1.5, y1:0.5, x2:1.5, y2:2.5 },
  '258': { x1:2.5, y1:0.5, x2:2.5, y2:2.5 },
  '048': { x1:0.5, y1:0.5, x2:2.5, y2:2.5 },
  '246': { x1:2.5, y1:0.5, x2:0.5, y2:2.5 },
};

/* =============================================
   DOM CACHE
   ============================================= */
const DOM = {};

function cacheDom() {
  // Screens
  DOM.lobbyScreen        = document.getElementById('lobbyScreen');
  DOM.waitingScreen      = document.getElementById('waitingScreen');
  DOM.gameScreen         = document.getElementById('gameScreen');

  // Lobby
  DOM.myNameInput        = document.getElementById('myNameInput');
  DOM.joinCodeInput      = document.getElementById('joinCodeInput');

  // Waiting
  DOM.roomCodeDisplay    = document.getElementById('roomCodeDisplay');
  DOM.connectionStatus   = document.getElementById('connectionStatus');

  // Game
  DOM.cells              = Array.from({ length: 9 }, (_, i) => document.getElementById(`cell-${i}`));
  DOM.board              = document.getElementById('board');
  DOM.scoreX             = document.getElementById('scoreX');
  DOM.scoreO             = document.getElementById('scoreO');
  DOM.scoreDraws         = document.getElementById('scoreDraws');
  DOM.scoreNameX         = document.getElementById('scoreNameX');
  DOM.scoreNameO         = document.getElementById('scoreNameO');
  DOM.scoreCardX         = document.getElementById('scoreCardX');
  DOM.scoreCardO         = document.getElementById('scoreCardO');
  DOM.youBadgeX          = document.getElementById('youBadgeX');
  DOM.youBadgeO          = document.getElementById('youBadgeO');
  DOM.turnIndicator      = document.getElementById('turnIndicator');
  DOM.turnAvatar         = document.getElementById('turnAvatar');
  DOM.turnName           = document.getElementById('turnName');
  DOM.turnText           = document.getElementById('turnText');
  DOM.connectionBanner   = document.getElementById('connectionBanner');
  DOM.connBannerText     = document.getElementById('connBannerText');
  DOM.winLineSvg         = document.getElementById('winLineSvg');
  DOM.winLine            = document.getElementById('winLine');

  // Modals
  DOM.resultModal        = document.getElementById('resultModal');
  DOM.confirmModal       = document.getElementById('confirmModal');
  DOM.disconnectedModal  = document.getElementById('disconnectedModal');
  DOM.resultIcon         = document.getElementById('resultIcon');
  DOM.resultTitle        = document.getElementById('resultTitle');
  DOM.resultDesc         = document.getElementById('resultDesc');

  // Toast
  DOM.toast              = document.getElementById('toast');
}

/* =============================================
   BACKGROUND PARTICLES
   ============================================= */
function initParticles() {
  const container = document.getElementById('bgParticles');
  const colors = ['#a78bfa', '#f472b6', '#34d399', '#fbbf24', '#60a5fa'];
  for (let i = 0; i < 25; i++) {
    const p = document.createElement('div');
    p.className = 'particle';
    const size = Math.random() * 6 + 2;
    p.style.cssText = `
      width: ${size}px; height: ${size}px;
      left: ${Math.random() * 100}%;
      background: ${colors[Math.floor(Math.random() * colors.length)]};
      animation-duration: ${Math.random() * 15 + 10}s;
      animation-delay: ${Math.random() * 10}s;
      filter: blur(${Math.random() > 0.5 ? 1 : 0}px);
    `;
    container.appendChild(p);
  }
}

/* =============================================
   ROOM CODE GENERATOR
   ============================================= */
function generateRoomCode() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // no confusing chars
  let code = '';
  for (let i = 0; i < 6; i++) {
    code += chars[Math.floor(Math.random() * chars.length)];
  }
  return code;
}

/* =============================================
   SCREEN NAVIGATION
   ============================================= */
function showScreen(screenId) {
  ['lobbyScreen', 'waitingScreen', 'gameScreen'].forEach(id => {
    const el = document.getElementById(id);
    if (id === screenId) {
      el.classList.remove('hidden');
    } else {
      el.classList.add('hidden');
    }
  });
}

/* =============================================
   CREATE ROOM (HOST)
   ============================================= */
function createRoom() {
  STATE.myName = DOM.myNameInput.value.trim() || 'Player 1';
  STATE.isHost = true;
  STATE.myRole = 'X';
  STATE.roomCode = generateRoomCode();

  DOM.roomCodeDisplay.textContent = STATE.roomCode;
  DOM.connectionStatus.textContent = 'Initialising connection...';
  showScreen('waitingScreen');

  initPeer(STATE.roomCode, true);
}

/* =============================================
   JOIN ROOM (GUEST)
   ============================================= */
function joinRoom() {
  const code = DOM.joinCodeInput.value.trim().toUpperCase();
  if (!code || code.length < 4) {
    showToast('⚠️ Please enter a valid room code');
    DOM.joinCodeInput.focus();
    return;
  }

  STATE.myName = DOM.myNameInput.value.trim() || 'Player 2';
  STATE.isHost = false;
  STATE.myRole = 'O';
  STATE.roomCode = code;

  DOM.roomCodeDisplay.textContent = code;
  DOM.connectionStatus.textContent = 'Connecting to room...';
  showScreen('waitingScreen');

  initPeer(code, false);
}

/* =============================================
   PEERJS INITIALISATION
   ============================================= */
function initPeer(roomCode, isHost) {
  // Clean up old peer
  if (peer) {
    peer.destroy();
    peer = null;
    conn = null;
  }

  const peerId = isHost
    ? `ttt-room-${roomCode}`
    : `ttt-join-${roomCode}-${Date.now()}`;

  peer = new Peer(peerId, {
    debug: 0,
    config: {
      iceServers: [
        { urls: 'stun:stun.l.google.com:19302' },
        { urls: 'stun:stun1.l.google.com:19302' },
      ]
    }
  });

  peer.on('open', (id) => {
    console.log('[Peer] My ID:', id);
    if (isHost) {
      DOM.connectionStatus.textContent = 'Room ready! Waiting for opponent...';
      // Listen for incoming connections
      peer.on('connection', (incomingConn) => {
        if (conn) {
          // Already have a connection — reject
          incomingConn.close();
          return;
        }
        conn = incomingConn;
        setupConnection();
      });
    } else {
      // Connect to host
      DOM.connectionStatus.textContent = 'Connecting...';
      conn = peer.connect(`ttt-room-${roomCode}`, { reliable: true });
      setupConnection();
    }
  });

  peer.on('error', (err) => {
    console.error('[Peer Error]', err);
    if (err.type === 'peer-unavailable') {
      showToast('❌ Room not found. Check the code!');
      DOM.connectionStatus.textContent = 'Room not found';
      setTimeout(() => {
        cleanup();
        showScreen('lobbyScreen');
      }, 2000);
    } else if (err.type === 'unavailable-id') {
      showToast('❌ Room code already in use. Try again!');
      DOM.connectionStatus.textContent = 'Code taken';
      setTimeout(() => {
        cleanup();
        showScreen('lobbyScreen');
      }, 2000);
    } else {
      DOM.connectionStatus.textContent = 'Connection error. Retrying...';
    }
  });

  peer.on('disconnected', () => {
    console.log('[Peer] Disconnected from signaling server');
    // Try to reconnect to signaling server (only for keepalive, not game-breaking)
    if (peer && !peer.destroyed) {
      try { peer.reconnect(); } catch(e) { /* ignore */ }
    }
  });
}

/* =============================================
   CONNECTION SETUP
   ============================================= */
function setupConnection() {
  conn.on('open', () => {
    console.log('[Conn] Connection established!');
    STATE.connected = true;

    // Send our name to the other player
    sendMsg({ type: 'hello', name: STATE.myName });
  });

  conn.on('data', (data) => {
    handleMessage(data);
  });

  conn.on('close', () => {
    console.log('[Conn] Connection closed');
    handleDisconnect();
  });

  conn.on('error', (err) => {
    console.error('[Conn Error]', err);
  });
}

/* =============================================
   MESSAGE PROTOCOL
   ============================================= */
function sendMsg(data) {
  if (conn && conn.open) {
    conn.send(data);
  }
}

function handleMessage(msg) {
  console.log('[MSG]', msg);

  switch (msg.type) {

    case 'hello':
      // We received the other player's name
      STATE.opponentName = msg.name;
      DOM.connectionStatus.textContent = `${msg.name} connected!`;

      if (STATE.isHost) {
        // Host now has both names → send authoritative 'start' to guest
        STATE.players.X = STATE.myName;
        STATE.players.O = STATE.opponentName;

        sendMsg({
          type: 'start',
          playerX: STATE.players.X,
          playerO: STATE.players.O,
        });

        // Start locally too
        startGame();
      }
      break;

    case 'start':
      // Guest receives authoritative player names from host
      STATE.players.X = msg.playerX;
      STATE.players.O = msg.playerO;
      startGame();
      break;

    case 'move':
      // Validate: the move must be from the correct current player (our opponent)
      if (msg.player === STATE.myRole) {
        console.warn('[MSG] Ignoring move — player sent a move for OUR role');
        return;
      }
      if (msg.player !== STATE.currentPlayer) {
        console.warn('[MSG] Ignoring move — not this players turn');
        return;
      }
      if (msg.index < 0 || msg.index > 8) {
        console.warn('[MSG] Ignoring move — invalid index');
        return;
      }
      applyMove(msg.index, msg.player);
      break;

    case 'new-round':
      hideModal('resultModal');
      resetRound();
      showToast('🔄 New round started!');
      break;

    case 'leave':
      handleDisconnect();
      break;
  }
}

/* =============================================
   START GAME (called once on both sides)
   ============================================= */
function startGame() {
  // Prevent double-start
  if (STATE.gameStarted) return;
  STATE.gameStarted = true;

  STATE.scores = { X: 0, O: 0, draws: 0 };

  initGameUI();
  showScreen('gameScreen');
  resetRound();

  showToast(`⚔️ ${STATE.players.X} vs ${STATE.players.O} — Game on!`);
}

/* =============================================
   INIT GAME UI
   ============================================= */
function initGameUI() {
  DOM.scoreNameX.textContent = STATE.players.X;
  DOM.scoreNameO.textContent = STATE.players.O;
  DOM.scoreX.textContent     = '0';
  DOM.scoreO.textContent     = '0';
  DOM.scoreDraws.textContent = '0';

  // Show "YOU" badge on your side
  if (STATE.myRole === 'X') {
    DOM.youBadgeX.classList.remove('hidden');
    DOM.youBadgeO.classList.add('hidden');
  } else {
    DOM.youBadgeO.classList.remove('hidden');
    DOM.youBadgeX.classList.add('hidden');
  }

  // Connection banner
  DOM.connectionBanner.classList.remove('disconnected');
  DOM.connBannerText.textContent = 'Connected';
}

/* =============================================
   ROUND MANAGEMENT
   ============================================= */
function resetRound() {
  STATE.board         = Array(9).fill(null);
  STATE.currentPlayer = 'X';
  STATE.gameOver      = false;

  DOM.cells.forEach(cell => {
    cell.textContent = '';
    cell.className   = 'cell';
    cell.disabled    = false;
  });

  DOM.winLineSvg.classList.remove('visible');
  DOM.winLine.setAttribute('x1', 0);
  DOM.winLine.setAttribute('y1', 0);
  DOM.winLine.setAttribute('x2', 0);
  DOM.winLine.setAttribute('y2', 0);

  updateTurnUI();
  updateScoreActiveState();
}

/* =============================================
   CELL CLICK HANDLER (local player)
   ============================================= */
function handleCellClick(index) {
  // Guards
  if (STATE.gameOver)              return;
  if (!STATE.connected)            return;
  if (STATE.board[index] !== null) return;

  // Only allow if it's MY turn
  if (STATE.currentPlayer !== STATE.myRole) {
    showToast("⏳ Wait for your opponent's move!");
    return;
  }

  // Make the move locally
  applyMove(index, STATE.myRole);

  // Send move to opponent
  sendMsg({ type: 'move', index: index, player: STATE.myRole });
}

/* =============================================
   APPLY MOVE (works for both local & remote)
   ============================================= */
function applyMove(index, player) {
  if (STATE.board[index] !== null) return; // safety: cell already taken
  if (STATE.gameOver) return;

  STATE.board[index] = player;

  const cell = DOM.cells[index];
  cell.textContent = player;
  cell.classList.add(player.toLowerCase());
  cell.disabled = true;

  // Check win
  const winResult = checkWin();
  if (winResult) {
    handleWin(player, winResult);
    return;
  }

  // Check draw
  if (checkDraw()) {
    handleDraw();
    return;
  }

  // Switch turn
  STATE.currentPlayer = (player === 'X') ? 'O' : 'X';
  updateTurnUI();
  updateScoreActiveState();
}

/* =============================================
   WIN / DRAW DETECTION
   ============================================= */
function checkWin() {
  for (const combo of WIN_COMBOS) {
    const [a, b, c] = combo;
    if (
      STATE.board[a] !== null &&
      STATE.board[a] === STATE.board[b] &&
      STATE.board[a] === STATE.board[c]
    ) {
      return combo;
    }
  }
  return null;
}

function checkDraw() {
  return STATE.board.every(cell => cell !== null);
}

/* =============================================
   WIN HANDLER
   ============================================= */
function handleWin(player, combo) {
  STATE.gameOver = true;

  combo.forEach(idx => {
    DOM.cells[idx].classList.add('winner');
  });

  disableAllCells();
  drawWinLine(combo);

  // Update score
  STATE.scores[player]++;
  const scoreEl = player === 'X' ? DOM.scoreX : DOM.scoreO;
  scoreEl.textContent = STATE.scores[player];
  scoreEl.classList.add('bump');
  setTimeout(() => scoreEl.classList.remove('bump'), 500);

  // Winner name
  const name = STATE.players[player];
  const iWon = (player === STATE.myRole);

  // Confetti only if I won
  if (iWon) launchConfetti(player);

  setTimeout(() => {
    DOM.resultIcon.textContent  = iWon ? '🏆' : '😞';
    DOM.resultTitle.textContent = iWon ? 'You Win!' : `${name} Wins!`;
    DOM.resultDesc.textContent  = iWon
      ? 'You dominated this round!'
      : `Better luck next time. ${name} takes this one.`;
    showModal('resultModal');
  }, 900);
}

/* =============================================
   DRAW HANDLER
   ============================================= */
function handleDraw() {
  STATE.gameOver = true;
  disableAllCells();

  STATE.scores.draws++;
  DOM.scoreDraws.textContent = STATE.scores.draws;
  DOM.scoreDraws.classList.add('bump');
  setTimeout(() => DOM.scoreDraws.classList.remove('bump'), 500);

  setTimeout(() => {
    DOM.resultIcon.textContent  = '🤝';
    DOM.resultTitle.textContent = "It's a Draw!";
    DOM.resultDesc.textContent  = 'So evenly matched! Try again.';
    showModal('resultModal');
  }, 600);
}

/* =============================================
   WIN LINE DRAWING
   ============================================= */
function drawWinLine(combo) {
  const key = combo.join('');
  const coords = WIN_LINE_COORDS[key];
  if (!coords) return;

  DOM.winLine.setAttribute('x1', coords.x1);
  DOM.winLine.setAttribute('y1', coords.y1);
  DOM.winLine.setAttribute('x2', coords.x2);
  DOM.winLine.setAttribute('y2', coords.y2);

  void DOM.winLineSvg.getBoundingClientRect();
  DOM.winLineSvg.classList.add('visible');
}

/* =============================================
   UI HELPERS
   ============================================= */
function updateTurnUI() {
  const player = STATE.currentPlayer;
  const name   = STATE.players[player];
  const isMyTurn = (player === STATE.myRole);

  // Fix grammar: "Your turn" vs "Alice's turn"
  if (isMyTurn) {
    DOM.turnText.textContent = 'Your turn';
  } else {
    DOM.turnText.textContent = `${name}'s turn`;
  }

  DOM.turnAvatar.textContent = player;
  DOM.turnAvatar.className   = `turn-avatar avatar-${player.toLowerCase()}`;
  DOM.turnIndicator.className = `turn-indicator turn-${player.toLowerCase()}${isMyTurn ? ' your-turn' : ''}`;
}

function updateScoreActiveState() {
  const player = STATE.currentPlayer;
  DOM.scoreCardX.classList.toggle('active-x', player === 'X');
  DOM.scoreCardO.classList.toggle('active-o', player === 'O');
}

function disableAllCells() {
  DOM.cells.forEach(cell => { cell.disabled = true; });
}

/* =============================================
   NEW ROUND (online — synced)
   ============================================= */
function requestNewRound() {
  if (!STATE.connected) return;
  hideModal('resultModal');
  resetRound();
  sendMsg({ type: 'new-round' });
  showToast('🔄 New round!');
}

function closeResultAndNextRound() {
  requestNewRound();
}

/* =============================================
   LEAVE / DISCONNECT
   ============================================= */
function confirmLeave() {
  hideModal('resultModal');
  showModal('confirmModal');
}

function closeConfirmModal() {
  hideModal('confirmModal');
}

function executeLeave() {
  hideModal('confirmModal');
  sendMsg({ type: 'leave' });
  cleanup();
  goToLobby();
}

function handleDisconnect() {
  // Prevent double-handling
  if (!STATE.connected && !STATE.gameStarted) return;
  STATE.connected = false;

  // If we're in game screen, show disconnected modal
  if (!DOM.gameScreen.classList.contains('hidden')) {
    hideModal('resultModal');
    hideModal('confirmModal');
    showModal('disconnectedModal');

    DOM.connectionBanner.classList.add('disconnected');
    DOM.connBannerText.textContent = 'Disconnected';
  } else {
    // Still in waiting screen
    showToast('❌ Connection lost');
    setTimeout(() => goToLobby(), 1500);
  }
}

function goToLobby() {
  hideModal('disconnectedModal');
  hideModal('resultModal');
  hideModal('confirmModal');
  cleanup();
  showScreen('lobbyScreen');

  // Clear URL params
  if (window.history.replaceState) {
    const url = new URL(window.location);
    url.searchParams.delete('room');
    window.history.replaceState({}, '', url);
  }
}

function cleanup() {
  STATE.connected = false;
  STATE.gameOver = true;
  STATE.gameStarted = false;
  STATE.opponentName = '';
  if (conn) {
    try { conn.close(); } catch(e) { /* ignore */ }
    conn = null;
  }
  if (peer) {
    try { peer.destroy(); } catch(e) { /* ignore */ }
    peer = null;
  }
}

function cancelWaiting() {
  cleanup();
  showScreen('lobbyScreen');
}

/* =============================================
   COPY & SHARE
   ============================================= */
function copyRoomCode() {
  const code = STATE.roomCode;
  navigator.clipboard.writeText(code).then(() => {
    showToast('📋 Room code copied!');
    const btn = document.getElementById('copyCodeBtn');
    btn.classList.add('copied');
    setTimeout(() => btn.classList.remove('copied'), 1500);
  }).catch(() => {
    // Fallback for mobile browsers that block clipboard
    showToast(`📋 Code: ${code}`);
  });
}

function shareRoomLink() {
  const url = new URL(window.location.href.split('?')[0]);
  url.searchParams.set('room', STATE.roomCode);
  const shareUrl = url.toString();

  if (navigator.share) {
    // Native share on mobile (iOS/Android)
    navigator.share({
      title: 'Tic Tac Toe – Join my game!',
      text: `Join my Tic Tac Toe game! Room code: ${STATE.roomCode}`,
      url: shareUrl,
    }).catch(() => {});
  } else {
    // Desktop fallback: copy link
    navigator.clipboard.writeText(shareUrl).then(() => {
      showToast('🔗 Game link copied!');
    }).catch(() => {
      showToast(`🔗 ${shareUrl}`);
    });
  }
}

/* =============================================
   MODALS
   ============================================= */
function showModal(id) {
  document.getElementById(id).classList.remove('hidden');
}

function hideModal(id) {
  document.getElementById(id).classList.add('hidden');
}

/* =============================================
   CONFETTI
   ============================================= */
function launchConfetti(player) {
  const colors = player === 'X'
    ? ['#a78bfa', '#7c3aed', '#c4b5fd', '#ddd6fe']
    : ['#f472b6', '#db2777', '#f9a8d4', '#fce7f3'];

  const shapes = ['◆', '●', '■', '▲', '★'];

  for (let i = 0; i < 50; i++) {
    setTimeout(() => {
      const el = document.createElement('div');
      el.className = 'confetti-piece';
      el.textContent = shapes[Math.floor(Math.random() * shapes.length)];
      el.style.cssText = `
        left: ${Math.random() * 100}vw; top: -20px;
        font-size: ${Math.random() * 14 + 8}px;
        color: ${colors[Math.floor(Math.random() * colors.length)]};
        animation-duration: ${Math.random() * 1.5 + 1.2}s;
      `;
      document.body.appendChild(el);
      setTimeout(() => el.remove(), 3000);
    }, i * 25);
  }
}

/* =============================================
   TOAST
   ============================================= */
let toastTimer = null;

function showToast(message) {
  DOM.toast.textContent = message;
  DOM.toast.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => DOM.toast.classList.remove('show'), 3000);
}

/* =============================================
   URL PARAM HANDLING (auto-join via link)
   ============================================= */
function checkUrlParams() {
  const params = new URLSearchParams(window.location.search);
  const roomCode = params.get('room');
  if (roomCode) {
    DOM.joinCodeInput.value = roomCode.toUpperCase();
    showToast(`🔗 Room code ${roomCode.toUpperCase()} loaded — enter your name and join!`);
  }
}

/* =============================================
   KEYBOARD SUPPORT
   ============================================= */
function handleKeyboard(e) {
  // Enter in lobby inputs
  if (!DOM.lobbyScreen.classList.contains('hidden')) {
    if (e.key === 'Enter' && document.activeElement === DOM.joinCodeInput) {
      joinRoom();
    }
    return;
  }

  // In game
  if (!DOM.gameScreen.classList.contains('hidden')) {
    const keyMap = { '1':6, '2':7, '3':8, '4':3, '5':4, '6':5, '7':0, '8':1, '9':2 };
    if (keyMap[e.key] !== undefined && !STATE.gameOver && STATE.connected) {
      handleCellClick(keyMap[e.key]);
    }

    if (e.key === 'Escape') {
      if (!DOM.resultModal.classList.contains('hidden')) hideModal('resultModal');
      if (!DOM.confirmModal.classList.contains('hidden')) hideModal('confirmModal');
    }
  }
}

/* =============================================
   INIT
   ============================================= */
function init() {
  cacheDom();
  initParticles();

  document.addEventListener('keydown', handleKeyboard);

  // Auto uppercase for room code input
  DOM.joinCodeInput.addEventListener('input', () => {
    DOM.joinCodeInput.value = DOM.joinCodeInput.value.toUpperCase();
  });

  // Check URL for auto-join
  checkUrlParams();

  // Focus name input
  DOM.myNameInput.focus();
}

document.addEventListener('DOMContentLoaded', init);
