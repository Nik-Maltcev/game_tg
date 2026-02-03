// ==================== ИНИЦИАЛИЗАЦИЯ ====================
const tg = window.Telegram.WebApp;
let socket = null;
let gameState = null;
let roomId = null;
let userId = null;
let selectedCard = null;
let selectedAttackCard = null;

tg.expand();
tg.ready();

// Получаем параметры из URL и sessionStorage
const urlParams = new URLSearchParams(window.location.search);
roomId = urlParams.get('room') || sessionStorage.getItem('roomId');
userId = sessionStorage.getItem('userId');

if (!roomId) {
    window.location.href = '/';
}

// ==================== УТИЛИТЫ ====================
function showNotification(message, type = 'info', duration = 3000) {
    const container = document.getElementById('notifications');
    const notification = document.createElement('div');
    notification.className = `notification ${type}`;
    notification.textContent = message;
    container.appendChild(notification);

    setTimeout(() => {
        notification.style.opacity = '0';
        notification.style.transform = 'translate(-50%, -20px)';
        setTimeout(() => notification.remove(), 300);
    }, duration);
}

// ==================== SOCKET.IO ====================
function initSocket() {
    const serverUrl = window.location.origin;
    socket = io(serverUrl);

    socket.on('connect', () => {
        console.log('Подключено к серверу');
        // Автоматически присоединяемся к комнате
        joinGame();
    });

    socket.on('disconnect', () => {
        showNotification('Соединение потеряно', 'error');
    });

    socket.on('game-state', (newState) => {
        gameState = newState;
        updateGameDisplay();
    });

    socket.on('player-left', (newState) => {
        gameState = newState;
        updateGameDisplay();
        showNotification('Игрок вышел из игры', 'info');
    });
}

function joinGame() {
    const userData = getUserData();
    userId = userData.id;
    
    socket.emit('join-room', {
        roomId: roomId,
        userData: userData
    }, (response) => {
        if (response.success) {
            gameState = response.gameState;
            if (response.gameState.gameState === 'playing') {
                // Запрашиваем полное состояние игры
                socket.emit('get-game-state', { roomId }, (gameResponse) => {
                    if (gameResponse.success) {
                        gameState = gameResponse.state;
                        updateGameDisplay();
                    }
                });
            }
        } else {
            showNotification(response.error, 'error');
            setTimeout(() => window.location.href = '/', 2000);
        }
    });
}

function getUserData() {
    const user = tg.initDataUnsafe?.user;
    if (user) {
        return {
            id: user.id.toString(),
            username: user.username || '',
            first_name: user.first_name || 'Игрок',
            last_name: user.last_name || '',
            photo_url: user.photo_url || null
        };
    }
    // Возвращаем сохранённый ID или генерируем новый
    return {
        id: userId || 'test_' + Math.random().toString(36).substr(2, 9),
        username: 'test_user',
        first_name: 'Тестовый',
        last_name: 'Игрок',
        photo_url: null
    };
}

// ==================== ОТОБРАЖЕНИЕ ИГРЫ ====================
function updateGameDisplay() {
    if (!gameState) return;

    // Обновляем информацию о козыре и колоде
    updateTrumpAndDeck();
    
    // Обновляем противников
    updateOpponents();
    
    // Обновляем стол
    updateTable();
    
    // Обновляем руку игрока
    updatePlayerHand();
    
    // Обновляем индикатор хода
    updateTurnIndicator();
    
    // Обновляем кнопки действий
    updateActionButtons();

    // Проверяем конец игры
    if (gameState.gameState === 'finished') {
        showGameOver();
    }
}

function updateTrumpAndDeck() {
    const trumpSuit = document.getElementById('trump-suit');
    const trumpCard = document.getElementById('trump-card');
    const deckCount = document.getElementById('deck-count');
    const discardCount = document.querySelector('.discard-count');

    if (gameState.trumpSuit) {
        trumpSuit.textContent = gameState.trumpSuit;
    }

    if (gameState.trumpCard) {
        const card = gameState.trumpCard;
        const isRed = card.suit === '♥' || card.suit === '♦';
        trumpCard.className = `trump-card ${isRed ? 'red' : 'black'}`;
        trumpCard.innerHTML = `
            <span class="rank">${card.rank}</span>
            <span class="suit">${card.suit}</span>
        `;
    }

    deckCount.textContent = gameState.deckCount || 0;
    
    // Скрываем колоду, если карт не осталось
    const deckPile = document.getElementById('deck-pile');
    if (gameState.deckCount === 0) {
        deckPile.style.opacity = '0.3';
    } else {
        deckPile.style.opacity = '1';
    }
}

function updateOpponents() {
    const container = document.getElementById('opponents-area');
    container.innerHTML = '';

    const opponents = gameState.players.filter(p => p.id !== userId);

    opponents.forEach(opponent => {
        const el = document.createElement('div');
        el.className = `opponent ${opponent.isAttacker ? 'attacker' : ''} ${opponent.isDefender ? 'defender' : ''}`;

        const isCurrentTurn = opponent.isAttacker || opponent.isDefender;
        const initials = (opponent.firstName?.[0] || opponent.username?.[0] || '?').toUpperCase();

        el.innerHTML = `
            <div class="opponent-avatar">
                ${opponent.photoUrl ? `<img src="${opponent.photoUrl}" alt="">` : initials}
                ${isCurrentTurn ? '<div class="opponent-turn-indicator">⚡</div>' : ''}
            </div>
            <div class="opponent-cards">
                ${Array(Math.min(opponent.cardsCount, 6)).fill(0).map(() => '<div class="opponent-card"></div>').join('')}
            </div>
            <div class="opponent-name">${opponent.firstName || opponent.username}</div>
            <div class="opponent-card-count">${opponent.cardsCount} карт</div>
        `;
        container.appendChild(el);
    });
}

function updateTable() {
    const container = document.getElementById('table-cards');
    container.innerHTML = '';

    if (!gameState.table) return;

    gameState.table.forEach((pair, index) => {
        const pairEl = document.createElement('div');
        pairEl.className = 'table-pair';

        // Карта атаки
        const attackCard = createCardElement(pair.attack);
        attackCard.dataset.cardId = pair.attack.id;
        attackCard.dataset.type = 'attack';
        
        // Если это неотбитая карта и мы защищаемся - делаем кликабельной
        const isDefender = gameState.isDefender;
        const needsDefense = !pair.defense;
        
        if (isDefender && needsDefense) {
            attackCard.classList.add('needs-defense');
            attackCard.addEventListener('click', () => selectAttackCard(pair.attack.id, attackCard));
        }

        pairEl.appendChild(attackCard);

        // Карта защиты (если есть)
        if (pair.defense) {
            const defenseCard = createCardElement(pair.defense);
            defenseCard.classList.add('defense-card');
            pairEl.appendChild(defenseCard);
        }

        container.appendChild(pairEl);
    });
}

function createCardElement(cardData) {
    const card = document.createElement('div');
    const isRed = cardData.suit === '♥' || cardData.suit === '♦';
    
    card.className = `card ${isRed ? 'red' : 'black'}`;
    card.innerHTML = `
        <div class="card-corner top">
            <span class="rank">${cardData.rank}</span>
            <span class="suit">${cardData.suit}</span>
        </div>
        <div class="card-center">${cardData.suit}</div>
        <div class="card-corner bottom">
            <span class="rank">${cardData.rank}</span>
            <span class="suit">${cardData.suit}</span>
        </div>
    `;
    
    return card;
}

function updatePlayerHand() {
    const container = document.getElementById('player-hand');
    container.innerHTML = '';

    if (!gameState.myCards) return;

    // Сортируем карты: сначала по масти, потом по номиналу
    const suits = ['♠', '♣', '♥', '♦'];
    const ranks = ['6', '7', '8', '9', '10', 'J', 'Q', 'K', 'A'];
    
    const sortedCards = [...gameState.myCards].sort((a, b) => {
        const suitDiff = suits.indexOf(a.suit) - suits.indexOf(b.suit);
        if (suitDiff !== 0) return suitDiff;
        return ranks.indexOf(a.rank) - ranks.indexOf(b.rank);
    });

    sortedCards.forEach((cardData, index) => {
        const card = createCardElement(cardData);
        card.dataset.cardId = cardData.id;
        
        // Добавляем анимацию раздачи для новых карт
        if (cardData.isNew) {
            card.classList.add('dealing');
            cardData.isNew = false;
        }

        // Проверяем, можно ли использовать карту
        const canPlay = canPlayCard(cardData);
        if (!canPlay) {
            card.classList.add('disabled');
        } else {
            card.addEventListener('click', () => selectCard(cardData.id, card));
        }

        container.appendChild(card);
    });

    // Обновляем позиционирование карт
    updateCardPositions();
}

function updateCardPositions() {
    const cards = document.querySelectorAll('#player-hand .card');
    const totalCards = cards.length;
    
    if (totalCards <= 1) return;

    const containerWidth = document.getElementById('player-hand').offsetWidth;
    const cardWidth = 60; // --card-width
    const overlap = Math.min(25, (containerWidth - cardWidth) / (totalCards - 1));

    cards.forEach((card, index) => {
        card.style.marginLeft = index === 0 ? '0' : `-${70 - overlap}px`;
    });
}

function canPlayCard(cardData) {
    // Если мы не атакуем и не защищаемся - нельзя играть
    if (!gameState.isAttacker && !gameState.isDefender) {
        return false;
    }

    // Если атакуем
    if (gameState.isAttacker) {
        // Если стол пустой - можно любую карту
        if (!gameState.table || gameState.table.length === 0) {
            return true;
        }
        
        // Иначе можно только карты того же номинала, что на столе
        const tableRanks = gameState.table.flatMap(t => [t.attack.rank, t.defense?.rank]).filter(Boolean);
        return tableRanks.includes(cardData.rank);
    }

    // Если защищаемся - можно любую карту (проверка валидности на сервере)
    if (gameState.isDefender && selectedAttackCard) {
        return true;
    }

    return false;
}

function selectCard(cardId, cardElement) {
    // Если выбираем карту для защиты
    if (gameState.isDefender && selectedAttackCard) {
        defend(selectedAttackCard, cardId);
        return;
    }

    // Если атакуем
    if (gameState.isAttacker) {
        // Убираем предыдущее выделение
        document.querySelectorAll('#player-hand .card.selected').forEach(c => {
            c.classList.remove('selected');
        });

        // Выделяем новую карту
        cardElement.classList.add('selected');
        selectedCard = cardId;

        // Автоматически атакуем
        attack(cardId);
    }
}

function selectAttackCard(cardId, cardElement) {
    // Убираем предыдущее выделение
    document.querySelectorAll('.table-pair .card.selected').forEach(c => {
        c.classList.remove('selected');
    });

    // Выделяем карту атаки
    cardElement.classList.add('selected');
    selectedAttackCard = cardId;

    showNotification('Выберите карту для защиты', 'info');
}

function updateTurnIndicator() {
    const indicator = document.getElementById('turn-indicator');
    const turnText = indicator.querySelector('.turn-text');

    if (gameState.isAttacker) {
        indicator.classList.add('show');
        turnText.textContent = 'Ваша атака!';
    } else if (gameState.isDefender) {
        indicator.classList.add('show');
        turnText.textContent = 'Защищайтесь!';
    } else {
        indicator.classList.remove('show');
    }
}

function updateActionButtons() {
    const btnTake = document.getElementById('btn-take');
    const btnDone = document.getElementById('btn-done');

    // Кнопка "Беру" - только для защищающегося, если есть неотбитые карты
    const hasUnbeatenCards = gameState.table?.some(t => !t.defense);
    if (gameState.isDefender && hasUnbeatenCards) {
        btnTake.style.display = 'flex';
    } else {
        btnTake.style.display = 'none';
    }

    // Кнопка "Бито" - только для атакующего, если все карты отбиты
    const allBeaten = gameState.table?.length > 0 && gameState.table.every(t => t.defense);
    if (gameState.isAttacker && allBeaten) {
        btnDone.style.display = 'flex';
    } else {
        btnDone.style.display = 'none';
    }
}

// ==================== ДЕЙСТВИЯ ====================
function attack(cardId) {
    socket.emit('attack', { cardId }, (response) => {
        if (response.success) {
            selectedCard = null;
            // Убираем выделение
            document.querySelectorAll('#player-hand .card.selected').forEach(c => {
                c.classList.remove('selected');
            });
        } else {
            showNotification(response.error, 'error');
        }
    });
}

function defend(attackCardId, defenseCardId) {
    socket.emit('defend', { attackCardId, defenseCardId }, (response) => {
        if (response.success) {
            selectedAttackCard = null;
            document.querySelectorAll('.card.selected').forEach(c => {
                c.classList.remove('selected');
            });
        } else {
            showNotification(response.error, 'error');
        }
    });
}

function takeCards() {
    socket.emit('take-cards', (response) => {
        if (!response.success) {
            showNotification(response.error, 'error');
        }
    });
}

function endAttack() {
    socket.emit('end-attack', (response) => {
        if (!response.success) {
            showNotification(response.error, 'error');
        }
    });
}

// ==================== МОДАЛЬНЫЕ ОКНА ====================
function initModals() {
    // Выход из игры
    document.getElementById('btn-exit-game').addEventListener('click', () => {
        document.getElementById('exit-modal').classList.add('active');
    });

    document.getElementById('btn-cancel-exit').addEventListener('click', () => {
        document.getElementById('exit-modal').classList.remove('active');
    });

    document.getElementById('btn-confirm-exit').addEventListener('click', () => {
        socket.emit('leave-room');
        window.location.href = '/';
    });

    // Играть снова
    document.getElementById('btn-play-again').addEventListener('click', () => {
        document.getElementById('game-over-modal').classList.remove('active');
        // Перезагружаем страницу для новой игры в той же комнате
        window.location.reload();
    });

    // В меню
    document.getElementById('btn-back-menu').addEventListener('click', () => {
        socket.emit('leave-room');
        window.location.href = '/';
    });

    // Кнопки действий
    document.getElementById('btn-take').addEventListener('click', takeCards);
    document.getElementById('btn-done').addEventListener('click', endAttack);
}

function showGameOver() {
    const modal = document.getElementById('game-over-modal');
    const icon = document.getElementById('game-over-icon');
    const title = document.getElementById('game-over-title');
    const message = document.getElementById('game-over-message');
    const results = document.getElementById('game-results');

    const isWinner = gameState.winner === userId;
    const isLoser = gameState.losers?.includes(userId);

    if (isWinner) {
        icon.textContent = '🏆';
        title.textContent = 'Победа!';
        message.textContent = 'Поздравляем! Вы выиграли!';
    } else if (isLoser) {
        icon.textContent = '🃏';
        title.textContent = 'Дурак!';
        message.textContent = 'Вы остались с картами...';
    } else {
        icon.textContent = '🤝';
        title.textContent = 'Игра окончена!';
        message.textContent = 'Спасибо за игру!';
    }

    // Показываем результаты
    results.innerHTML = '';
    gameState.players.forEach((player, index) => {
        const isPlayerWinner = player.id === gameState.winner;
        const isPlayerLoser = gameState.losers?.includes(player.id);
        
        const resultItem = document.createElement('div');
        resultItem.className = 'result-item';
        resultItem.innerHTML = `
            <span>${index + 1}. ${player.firstName || player.username}</span>
            <span class="result-rank">${isPlayerWinner ? '🥇' : isPlayerLoser ? '🃏' : ''}</span>
        `;
        results.appendChild(resultItem);
    });

    modal.classList.add('active');
}

// ==================== ИНИЦИАЛИЗАЦИЯ ====================
document.addEventListener('DOMContentLoaded', () => {
    initSocket();
    initModals();

    // Обработка изменения размера окна
    window.addEventListener('resize', updateCardPositions);
});

// Обработка закрытия страницы
window.addEventListener('beforeunload', () => {
    if (socket) {
        socket.emit('leave-room');
    }
});
