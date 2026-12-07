const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const path = require('path');

const app = express();
const server = http.createServer(app);
const io = new Server(server);

app.use(express.static(path.join(__dirname, 'public')));

const ROWS = 10;
const COLS = 10;
const MINES = 15;

const rooms = {};

function generateField() {
  const field = Array.from({ length: ROWS }, () =>
    Array.from({ length: COLS }, () => ({
      mine: false, revealed: false, flagged: false, adjacent: 0,
    }))
  );

  let placed = 0;
  while (placed < MINES) {
    const r = Math.floor(Math.random() * ROWS);
    const c = Math.floor(Math.random() * COLS);
    if (!field[r][c].mine) { field[r][c].mine = true; placed++; }
  }

  for (let r = 0; r < ROWS; r++) {
    for (let c = 0; c < COLS; c++) {
        if (field[r][c].mine) continue;
        let count = 0;
        for (let dr = -1; dr <= 1; dr++) {
          for (let dc = -1; dc <= 1; dc++) {
            const nr = r + dr, nc = c + dc;
            if (nr >= 0 && nr < ROWS && nc >= 0 && nc < COLS && field[nr][nc].mine) count++;
          }
        }
        field[r][c].adjacent = count;
      }
    }
    return field;
}

function floodReveal(field, r, c, revealedCells) {
  if (r < 0 || r >= ROWS || c < 0 || c >= COLS) return;
  const cell = field[r][c];
  if (cell.revealed || cell.flagged || cell.mine) return;
  cell.revealed = true;
  revealedCells.push({ r, c, adjacent: cell.adjacent });
  if (cell.adjacent === 0) {
    for (let dr = -1; dr <= 1; dr++) {
      for (let dc = -1; dc <= 1; dc++) {
        if (dr === 0 && dc === 0) continue;
        floodReveal(field, r + dr, c + dc, revealedCells);
      }
    }
  }
}

function createRoom(roomId) {
  return {
    id: roomId,
    players: {}
    started: false, finished: false, winner: null,
  };
}

function countSafeCells() { return ROWS * COLS - MINES; }

function broadcastState(room) {
  const safeTotal = countSafeCells();
  const playersList = Object.values(room.players).map(p => ({
    name: p.name, revealed: p.revealedCount, alive: p.alive,
  }));
  io.to(room.id).emit('state', {
    players: playersList, started: room.started,
    finished: room.finished, winner: room.winner, safeTotal,
  });
}

io.on('connection', (socket) => {
  socket.on('join', ({ roomId, name }) => {
    roomId = (roomId || 'default').trim().toLowerCase();
    name = (name || 'Игрок').trim().slice(0, 16);
    if (!rooms[roomId]) rooms[roomId] = createRoom(roomId);
    const room = rooms[roomId];
    if (room.started) {
      socket.emit('error-msg', 'Игра уже началась. Попробуйте другую комнату.');
      return;
    }
      socket.join(roomId);
      socket.data.roomId = roomId;
      socket.data.name = name;
      room.players[socket.id] = { name, field: generateField(), revealedCount: 0, alive: true };
      socket.emit('joined', { rows: ROWS, cols: COLS, mines: MINES, roomId });
      if (Object.keys(room.players).length >= 2 && !room.started) {
        room.started = true;
        io.to(roomId).emit('start', { rows: ROWS, cols: COLS, mines: MINES });
      }
      broadcastState(room);
    });

    socket.on('reveal', ({ r, c }) => {
      const room = rooms[socket.data.roomId];
      if (!room || room.finished || !room.started) return;
      const player = room.players[socket.id];
      if (!player || !player.alive) return;
      const cell = player.field[r][c];
      if (cell.revealed || cell.flagged) return;
      if (cell.mine) {
        player.alive = false;
        socket.emit('explode', { r, c });
        broadcastState(room);
        const alive = Object.values(room.players).filter(p => p.alive);
        if (alive.length === 0) {
          room.finished = true;
          room.winner = null;
          io.to(room.id).emit('game-over', { winner: null });
        }
        return;
      }
      const revealedCells = [];
      floodReveal(player.field, r, c, revealedCells);
      player.revealedCount += revealedCells.length;
      socket.emit('revealed', revealedCells);
      broadcastState(room);
      if (player.revealedCount >= countSafeCells()) {
        room.finished = true;
        room.winner = player.name;
        io.to(room.id).emit('game-over', { winner: player.name });
      }
    });

    socket.on('flag', ({ r, c }) => {
      const room = rooms[socket.data.roomId];
      if (!room || room.finished || !room.started) return;
      const player = room.players[socket.id];
      if (!player) return;
      const cell = player.field[r][c];
      if (cell.revealed) return;
      cell.flagged = !cell.flagged;
      socket.emit('flagged', { r, c, flagged: cell.flagged });
    });

    socket.on('disconnect', () => {
      const roomId = socket.data.roomId;
      if (!roomId) return;
      const room = rooms[roomId];
      if (!room) return;
      delete room.players[socket.id];
      if (Object.keys(room.players).length === 0) delete rooms[roomId];
      else broadcastState(room);
    });
  });

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => {
  console.log('Сервер запущен: http://localhost:${PORT}');
});  
