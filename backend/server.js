const express = require('express');
const http = require('http');
const socketIo = require('socket.io');
const cors = require('cors');
const { v4: uuidv4 } = require('uuid');
const path = require('path');

const app = express();
const server = http.createServer(app);
const io = socketIo(server, {
  cors: {
    origin: "*",
    methods: ["GET", "POST"]
  }
});

app.use(cors());
app.use(express.json());
app.use(express.static(path.join(__dirname, '../frontend')));

// ==================== КЛАССЫ ИГРЫ ====================

class Card {
  constructor(suit, rank) {
    this.suit = suit; // масть: ♠ ♥ ♦ ♣
    this.rank = rank; // номинал: 6, 7, 8, 9, 10, J, Q, K, A
    this.id = `${suit}${rank}`;
  }

  toString() {
    return `${this.rank}${this.suit}`;
  }
}

class Deck {
  constructor() {
    const suits = ['♠', '♥', '♦', '♣'];
    const ranks = ['6', '7', '8', '9', '10', 'J', 'Q', 'K', 'A'];
    this.cards = [];
    
    for (const suit of suits) {
      for (const rank of ranks) {
        this.cards.push(new Card(suit, rank));
      }
    }
    this.shuffle();
  }

  shuffle() {
    for (let i = this.cards.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [this.cards[i], this.cards[j]] = [this.cards[j], this.cards[i]];
    }
  }

  draw() {
    return this.cards.pop();
  }

  get length() {
    return this.cards.length;
  }
}

class Player {
  constructor(socketId, userData) {
    this.socketId = socketId;
    this.id = userData.id;
    this.username = userData.username || 'Игрок';
    this.firstName = userData.first_name || '';
    this.lastName = userData.last_name || '';
    this.photoUrl = userData.photo_url || null;
    this.cards = [];
    this.isReady = false;
    this.isAttacker = false;
    this.isDefender = false;
    this.hasTakenCards = false;
  }

  addCard(card) {
    this.cards.push(card);
  }

  removeCard(cardId) {
    const index = this.cards.findIndex(c => c.id === cardId);
    if (index !== -1) {
      return this.cards.splice(index, 1)[0];
    }
    return null;
  }

  hasCard(cardId) {
    return this.cards.some(c => c.id === cardId);
  }

  get cardsCount() {
    return this.cards.length;
  }
}

class Game {
  constructor(roomId, gameMode = 'classic') {
    this.roomId = roomId;
    this.players = [];
    this.deck = null;
    this.trumpCard = null;
    this.trumpSuit = null;
    this.table = []; // [{attack: Card, defense: Card | null}]
    this.discardPile = [];
    this.currentAttacker = null;
    this.currentDefender = null;
    this.gameState = 'waiting'; // waiting, playing, finished
    this.gameMode = gameMode; // classic, throw-in
    this.maxPlayers = 6;
    this.minPlayers = 2;
    this.turnTime = 60; // секунд на ход
    this.turnTimer = null;
    this.winner = null;
    this.losers = [];
    this.createdAt = Date.now();
  }

  addPlayer(socketId, userData) {
    if (this.players.length >= this.maxPlayers) {
      return { success: false, error: 'Комната заполнена' };
    }
    if (this.players.find(p => p.id === userData.id)) {
      return { success: false, error: 'Вы уже в комнате' };
    }
    
    const player = new Player(socketId, userData);
    this.players.push(player);
    return { success: true, player };
  }

  removePlayer(playerId) {
    const index = this.players.findIndex(p => p.id === playerId);
    if (index !== -1) {
      const player = this.players.splice(index, 1)[0];
      // Если игра идёт, возвращаем карты игрока в колоду
      if (this.gameState === 'playing') {
        this.discardPile.push(...player.cards);
        this.checkGameEnd();
      }
      return player;
    }
    return null;
  }

  startGame() {
    if (this.players.length < this.minPlayers) {
      return { success: false, error: 'Недостаточно игроков' };
    }

    this.gameState = 'playing';
    this.deck = new Deck();
    
    // Раздаём по 6 карт каждому
    for (let i = 0; i < 6; i++) {
      for (const player of this.players) {
        player.addCard(this.deck.draw());
      }
    }

    // Определяем козырь
    this.trumpCard = this.deck.draw();
    this.trumpSuit = this.trumpCard.suit;
    this.deck.cards.unshift(this.trumpCard); // Козырь внизу колоды

    // Определяем первого атакующего (минимальный козырь)
    let minTrump = null;
    let firstAttacker = null;

    for (const player of this.players) {
      const trumps = player.cards.filter(c => c.suit === this.trumpSuit);
      for (const trump of trumps) {
        const rankValue = this.getRankValue(trump.rank);
        if (minTrump === null || rankValue < minTrump) {
          minTrump = rankValue;
          firstAttacker = player;
        }
      }
    }

    // Если никто не имеет козырей - первый в списке
    if (!firstAttacker) {
      firstAttacker = this.players[0];
    }

    this.setRoles(firstAttacker);

    return { success: true };
  }

  setRoles(attacker) {
    // Сбрасываем роли
    this.players.forEach(p => {
      p.isAttacker = false;
      p.isDefender = false;
    });

    const attackerIndex = this.players.findIndex(p => p.id === attacker.id);
    const defenderIndex = (attackerIndex + 1) % this.players.length;

    this.players[attackerIndex].isAttacker = true;
    this.players[defenderIndex].isDefender = true;

    this.currentAttacker = this.players[attackerIndex];
    this.currentDefender = this.players[defenderIndex];
  }

  getRankValue(rank) {
    const values = { '6': 6, '7': 7, '8': 8, '9': 9, '10': 10, 'J': 11, 'Q': 12, 'K': 13, 'A': 14 };
    return values[rank] || 0;
  }

  canBeat(attackCard, defenseCard) {
    if (defenseCard.suit === attackCard.suit) {
      return this.getRankValue(defenseCard.rank) > this.getRankValue(attackCard.rank);
    }
    if (defenseCard.suit === this.trumpSuit && attackCard.suit !== this.trumpSuit) {
      return true;
    }
    return false;
  }

  attack(playerId, cardId) {
    const player = this.players.find(p => p.id === playerId);
    if (!player || !player.isAttacker) {
      return { success: false, error: 'Не ваш ход' };
    }

    if (!player.hasCard(cardId)) {
      return { success: false, error: 'У вас нет такой карты' };
    }

    // Проверяем правила подкидывания
    if (this.table.length > 0) {
      const tableRanks = this.table.flatMap(t => [t.attack.rank, t.defense?.rank]).filter(Boolean);
      const card = player.cards.find(c => c.id === cardId);
      if (!tableRanks.includes(card.rank)) {
        return { success: false, error: 'Этот номинал не на столе' };
      }
      if (this.table.length >= this.currentDefender.cardsCount) {
        return { success: false, error: 'Больше подкинуть нельзя' };
      }
      if (this.table.length >= 6) {
        return { success: false, error: 'Максимум 6 карт' };
      }
    }

    const card = player.removeCard(cardId);
    this.table.push({ attack: card, defense: null });

    return { success: true };
  }

  defend(playerId, attackCardId, defenseCardId) {
    const player = this.players.find(p => p.id === playerId);
    if (!player || !player.isDefender) {
      return { success: false, error: 'Не ваш ход' };
    }

    const tablePair = this.table.find(t => t.attack.id === attackCardId && !t.defense);
    if (!tablePair) {
      return { success: false, error: 'Некорректная атака' };
    }

    if (!player.hasCard(defenseCardId)) {
      return { success: false, error: 'У вас нет такой карты' };
    }

    const defenseCard = player.cards.find(c => c.id === defenseCardId);
    if (!this.canBeat(tablePair.attack, defenseCard)) {
      return { success: false, error: 'Нельзя побить этой картой' };
    }

    player.removeCard(defenseCardId);
    tablePair.defense = defenseCard;

    return { success: true };
  }

  takeCards(playerId) {
    const player = this.players.find(p => p.id === playerId);
    if (!player || !player.isDefender) {
      return { success: false, error: 'Не ваш ход' };
    }

    if (this.table.length === 0 || this.table.every(t => t.defense)) {
      return { success: false, error: 'Нечего брать' };
    }

    // Забираем все карты со стола
    const allCards = this.table.flatMap(t => [t.attack, t.defense]).filter(Boolean);
    player.cards.push(...allCards);
    player.hasTakenCards = true;

    this.table = [];
    this.refillCards();
    this.nextTurn(true);

    return { success: true };
  }

  endAttack(playerId) {
    const player = this.players.find(p => p.id === playerId);
    if (!player || !player.isAttacker) {
      return { success: false, error: 'Не ваш ход' };
    }

    if (this.table.length === 0) {
      return { success: false, error: 'Нельзя закончить без атаки' };
    }

    // Проверяем, что все карты отбиты
    if (this.table.some(t => !t.defense)) {
      return { success: false, error: 'Не все карты отбиты' };
    }

    // Отбой - все карты в сброс
    this.discardPile.push(...this.table.flatMap(t => [t.attack, t.defense]));
    this.table = [];
    this.refillCards();
    this.nextTurn(false);

    return { success: true };
  }

  refillCards() {
    // Сначала атакующий берёт до 6 карт
    while (this.currentAttacker.cardsCount < 6 && this.deck.length > 0) {
      this.currentAttacker.addCard(this.deck.draw());
    }
    // Затем защищающийся
    while (this.currentDefender.cardsCount < 6 && this.deck.length > 0) {
      this.currentDefender.addCard(this.deck.draw());
    }
    // Затем остальные (в режиме подкидного)
    if (this.gameMode === 'throw-in') {
      for (const player of this.players) {
        while (player.cardsCount < 6 && this.deck.length > 0) {
          player.addCard(this.deck.draw());
        }
      }
    }
  }

  nextTurn(defenderTookCards) {
    const attackerIndex = this.players.findIndex(p => p.id === this.currentAttacker.id);
    const defenderIndex = this.players.findIndex(p => p.id === this.currentDefender.id);

    let nextAttacker;
    if (defenderTookCards) {
      // Если защищающийся взял карты - он пропускает ход, следующий атакует
      nextAttacker = this.players[(defenderIndex + 1) % this.players.length];
    } else {
      // Если отбился - следующий атакует
      nextAttacker = this.players[defenderIndex];
    }

    this.setRoles(nextAttacker);
    this.checkGameEnd();
  }

  checkGameEnd() {
    // Убираем игроков без карт
    const activePlayers = this.players.filter(p => p.cardsCount > 0 || this.deck.length > 0);
    const finishedPlayers = this.players.filter(p => p.cardsCount === 0 && this.deck.length === 0);

    if (finishedPlayers.length === this.players.length - 1 && this.players.length > 1) {
      // Один остался с картами - он в дураках
      const loser = this.players.find(p => p.cardsCount > 0);
      this.losers = [loser];
      this.winner = finishedPlayers[0];
      this.gameState = 'finished';
    } else if (finishedPlayers.length === this.players.length) {
      // Ничья
      this.gameState = 'finished';
    }
  }

  getState() {
    return {
      roomId: this.roomId,
      gameState: this.gameState,
      gameMode: this.gameMode,
      trumpSuit: this.trumpSuit,
      trumpCard: this.trumpCard,
      deckCount: this.deck?.length || 0,
      table: this.table,
      players: this.players.map(p => ({
        id: p.id,
        username: p.username,
        firstName: p.firstName,
        photoUrl: p.photoUrl,
        cardsCount: p.cardsCount,
        isAttacker: p.isAttacker,
        isDefender: p.isDefender,
        isReady: p.isReady
      })),
      currentAttacker: this.currentAttacker?.id,
      currentDefender: this.currentDefender?.id,
      winner: this.winner?.id,
      losers: this.losers.map(p => p.id)
    };
  }

  getPlayerState(playerId) {
    const player = this.players.find(p => p.id === playerId);
    if (!player) return null;

    return {
      ...this.getState(),
      myCards: player.cards,
      myId: player.id,
      isAttacker: player.isAttacker,
      isDefender: player.isDefender
    };
  }
}

// ==================== ХРАНИЛИЩЕ ИГР ====================

const games = new Map();

function createGame(roomId, gameMode = 'classic') {
  const game = new Game(roomId, gameMode);
  games.set(roomId, game);
  return game;
}

function getGame(roomId) {
  return games.get(roomId);
}

function deleteGame(roomId) {
  games.delete(roomId);
}

// ==================== SOCKET.IO ОБРАБОТЧИКИ ====================

io.on('connection', (socket) => {
  console.log('Новое подключение:', socket.id);

  // Создание комнаты
  socket.on('create-room', (data, callback) => {
    const { roomId, userData, gameMode } = data;
    
    if (getGame(roomId)) {
      callback({ success: false, error: 'Комната уже существует' });
      return;
    }

    const game = createGame(roomId, gameMode);
    const result = game.addPlayer(socket.id, userData);
    
    if (result.success) {
      socket.join(roomId);
      socket.roomId = roomId;
      socket.playerId = userData.id;
      callback({ success: true, gameState: game.getState() });
      socket.to(roomId).emit('player-joined', game.getState());
    } else {
      deleteGame(roomId);
      callback(result);
    }
  });

  // Присоединение к комнате
  socket.on('join-room', (data, callback) => {
    const { roomId, userData } = data;
    const game = getGame(roomId);
    
    if (!game) {
      callback({ success: false, error: 'Комната не найдена' });
      return;
    }

    if (game.gameState !== 'waiting') {
      callback({ success: false, error: 'Игра уже началась' });
      return;
    }

    const result = game.addPlayer(socket.id, userData);
    
    if (result.success) {
      socket.join(roomId);
      socket.roomId = roomId;
      socket.playerId = userData.id;
      callback({ success: true, gameState: game.getState() });
      socket.to(roomId).emit('player-joined', game.getState());
    } else {
      callback(result);
    }
  });

  // Готовность игрока
  socket.on('player-ready', () => {
    const game = getGame(socket.roomId);
    if (!game) return;

    const player = game.players.find(p => p.id === socket.playerId);
    if (player) {
      player.isReady = !player.isReady;
      io.to(socket.roomId).emit('game-state', game.getState());
    }
  });

  // Начало игры
  socket.on('start-game', (callback) => {
    const game = getGame(socket.roomId);
    if (!game) {
      callback({ success: false, error: 'Игра не найдена' });
      return;
    }

    const result = game.startGame();
    if (result.success) {
      // Отправляем полное состояние каждому игроку
      game.players.forEach(p => {
        io.to(p.socketId).emit('game-started', game.getPlayerState(p.id));
      });
    }
    callback(result);
  });

  // Атака
  socket.on('attack', (data, callback) => {
    const { cardId } = data;
    const game = getGame(socket.roomId);
    if (!game) {
      callback({ success: false, error: 'Игра не найдена' });
      return;
    }

    const result = game.attack(socket.playerId, cardId);
    if (result.success) {
      game.players.forEach(p => {
        io.to(p.socketId).emit('game-state', game.getPlayerState(p.id));
      });
    }
    callback(result);
  });

  // Защита
  socket.on('defend', (data, callback) => {
    const { attackCardId, defenseCardId } = data;
    const game = getGame(socket.roomId);
    if (!game) {
      callback({ success: false, error: 'Игра не найдена' });
      return;
    }

    const result = game.defend(socket.playerId, attackCardId, defenseCardId);
    if (result.success) {
      game.players.forEach(p => {
        io.to(p.socketId).emit('game-state', game.getPlayerState(p.id));
      });
    }
    callback(result);
  });

  // Взять карты
  socket.on('take-cards', (callback) => {
    const game = getGame(socket.roomId);
    if (!game) {
      callback({ success: false, error: 'Игра не найдена' });
      return;
    }

    const result = game.takeCards(socket.playerId);
    if (result.success) {
      game.players.forEach(p => {
        io.to(p.socketId).emit('game-state', game.getPlayerState(p.id));
      });
    }
    callback(result);
  });

  // Закончить атаку (бито)
  socket.on('end-attack', (callback) => {
    const game = getGame(socket.roomId);
    if (!game) {
      callback({ success: false, error: 'Игра не найдена' });
      return;
    }

    const result = game.endAttack(socket.playerId);
    if (result.success) {
      game.players.forEach(p => {
        io.to(p.socketId).emit('game-state', game.getPlayerState(p.id));
      });
    }
    callback(result);
  });

  // Выход из комнаты
  socket.on('leave-room', () => {
    if (socket.roomId && socket.playerId) {
      const game = getGame(socket.roomId);
      if (game) {
        game.removePlayer(socket.playerId);
        socket.leave(socket.roomId);
        
        if (game.players.length === 0) {
          deleteGame(socket.roomId);
        } else {
          io.to(socket.roomId).emit('player-left', game.getState());
        }
      }
    }
  });

  // Отключение
  socket.on('disconnect', () => {
    console.log('Отключение:', socket.id);
    if (socket.roomId && socket.playerId) {
      const game = getGame(socket.roomId);
      if (game) {
        game.removePlayer(socket.playerId);
        
        if (game.players.length === 0) {
          deleteGame(socket.roomId);
        } else {
          io.to(socket.roomId).emit('player-left', game.getState());
        }
      }
    }
  });
});

// ==================== HTTP МАРШРУТЫ ====================

app.get('/', (req, res) => {
  res.sendFile(path.join(__dirname, '../frontend/index.html'));
});

app.get('/game/:roomId', (req, res) => {
  res.sendFile(path.join(__dirname, '../frontend/game.html'));
});

app.get('/api/rooms/:roomId', (req, res) => {
  const game = getGame(req.params.roomId);
  if (game) {
    res.json(game.getState());
  } else {
    res.status(404).json({ error: 'Комната не найдена' });
  }
});

// ==================== ЗАПУСК СЕРВЕРА ====================

const PORT = process.env.PORT || 3000;
const HOST = process.env.HOST || '0.0.0.0';

server.listen(PORT, HOST, () => {
  console.log(`Сервер запущен на ${HOST}:${PORT}`);
});
