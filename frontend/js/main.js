// ==================== ИНИЦИАЛИЗАЦИЯ TELEGRAM WEB APP ====================
const tg = window.Telegram.WebApp;
let socket = null;
let currentRoomId = null;
let currentUser = null;
let selectedGameMode = 'classic';

// Расширяем на весь экран
tg.expand();
tg.ready();

// Устанавливаем цвета из темы Telegram
document.documentElement.style.setProperty('--tg-theme-bg-color', tg.backgroundColor || '#1a1a2e');
document.documentElement.style.setProperty('--tg-theme-text-color', tg.textColor || '#ffffff');
document.documentElement.style.setProperty('--tg-theme-button-color', tg.buttonColor || '#34c759');
document.documentElement.style.setProperty('--tg-theme-button-text-color', tg.buttonTextColor || '#000000');

// Получаем данные пользователя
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
    // Для тестирования без Telegram
    return {
        id: 'test_' + Math.random().toString(36).substr(2, 9),
        username: 'test_user',
        first_name: 'Тестовый',
        last_name: 'Игрок',
        photo_url: null
    };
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

function generateRoomCode() {
    return Math.random().toString(36).substring(2, 8).toUpperCase();
}

function switchScreen(screenId) {
    document.querySelectorAll('.screen').forEach(screen => {
        screen.classList.remove('active');
    });
    document.getElementById(screenId).classList.add('active');
}

function copyToClipboard(text) {
    if (navigator.clipboard) {
        navigator.clipboard.writeText(text).then(() => {
            showNotification('Код скопирован!', 'success');
        });
    } else {
        const textarea = document.createElement('textarea');
        textarea.value = text;
        document.body.appendChild(textarea);
        textarea.select();
        document.execCommand('copy');
        document.body.removeChild(textarea);
        showNotification('Код скопирован!', 'success');
    }
}

// ==================== SOCKET.IO ====================
function initSocket() {
    // Определяем URL сервера
    const serverUrl = window.location.origin;
    socket = io(serverUrl);

    socket.on('connect', () => {
        console.log('Подключено к серверу');
    });

    socket.on('disconnect', () => {
        console.log('Отключено от сервера');
        showNotification('Соединение потеряно', 'error');
    });

    socket.on('player-joined', (gameState) => {
        updateLobbyPlayers(gameState.players);
        showNotification('Игрок присоединился!', 'success');
    });

    socket.on('player-left', (gameState) => {
        updateLobbyPlayers(gameState.players);
        showNotification('Игрок вышел', 'info');
    });

    socket.on('game-state', (gameState) => {
        if (document.getElementById('lobby-screen').classList.contains('active')) {
            updateLobbyPlayers(gameState.players);
        }
    });

    socket.on('game-started', (gameState) => {
        // Сохраняем состояние игры и переходим на страницу игры
        sessionStorage.setItem('gameState', JSON.stringify(gameState));
        sessionStorage.setItem('roomId', currentRoomId);
        sessionStorage.setItem('userId', currentUser.id);
        window.location.href = `/game.html?room=${currentRoomId}`;
    });
}

// ==================== ГЛАВНОЕ МЕНЮ ====================
function initMainMenu() {
    const userData = getUserData();
    currentUser = userData;

    // Отображаем информацию о пользователе
    const userInfoEl = document.getElementById('user-info');
    const userPhotoEl = document.getElementById('user-photo');
    const userNameEl = document.getElementById('user-name');

    userNameEl.textContent = userData.first_name;
    if (userData.photo_url) {
        userPhotoEl.src = userData.photo_url;
    } else {
        userPhotoEl.style.display = 'none';
        userNameEl.textContent = userData.first_name.charAt(0).toUpperCase();
        userNameEl.style.fontSize = '24px';
        userNameEl.style.fontWeight = '700';
    }

    // Кнопка создания комнаты
    document.getElementById('btn-create-room').addEventListener('click', () => {
        switchScreen('create-room-screen');
    });

    // Кнопка присоединения
    document.getElementById('btn-join-room').addEventListener('click', () => {
        switchScreen('join-room-screen');
    });

    // Кнопка приглашения друга
    document.getElementById('btn-invite-friend').addEventListener('click', () => {
        inviteFriend();
    });

    // Кнопка правил
    document.getElementById('btn-rules').addEventListener('click', () => {
        switchScreen('rules-screen');
    });
}

// ==================== СОЗДАНИЕ КОМНАТЫ ====================
function initCreateRoom() {
    // Выбор режима игры
    document.querySelectorAll('.mode-btn').forEach(btn => {
        btn.addEventListener('click', () => {
            document.querySelectorAll('.mode-btn').forEach(b => b.classList.remove('active'));
            btn.classList.add('active');
            selectedGameMode = btn.dataset.mode;
        });
    });

    // Кнопка создания
    document.getElementById('btn-create-confirm').addEventListener('click', () => {
        createRoom();
    });

    // Кнопка назад
    document.querySelector('#create-room-screen .btn-back').addEventListener('click', () => {
        switchScreen('main-menu');
    });
}

function createRoom() {
    const roomId = generateRoomCode();
    currentRoomId = roomId;

    if (!socket) initSocket();

    socket.emit('create-room', {
        roomId: roomId,
        userData: currentUser,
        gameMode: selectedGameMode
    }, (response) => {
        if (response.success) {
            showLobby(roomId, response.gameState);
        } else {
            showNotification(response.error, 'error');
        }
    });
}

// ==================== ПРИСОЕДИНЕНИЕ К КОМНАТЕ ====================
function initJoinRoom() {
    document.getElementById('btn-join-confirm').addEventListener('click', () => {
        const roomCode = document.getElementById('room-code-input').value.trim().toUpperCase();
        if (roomCode.length < 4) {
            showNotification('Введите код комнаты', 'error');
            return;
        }
        joinRoom(roomCode);
    });

    document.querySelector('#join-room-screen .btn-back').addEventListener('click', () => {
        switchScreen('main-menu');
    });
}

function joinRoom(roomId) {
    currentRoomId = roomId;

    if (!socket) initSocket();

    socket.emit('join-room', {
        roomId: roomId,
        userData: currentUser
    }, (response) => {
        if (response.success) {
            showLobby(roomId, response.gameState);
        } else {
            showNotification(response.error, 'error');
        }
    });
}

// ==================== ЛОББИ ====================
function showLobby(roomId, gameState) {
    switchScreen('lobby-screen');
    document.getElementById('lobby-room-code').textContent = roomId;
    updateLobbyPlayers(gameState.players);
}

function updateLobbyPlayers(players) {
    const container = document.getElementById('players-list');
    container.innerHTML = '';

    const isHost = players[0]?.id === currentUser.id;
    const allReady = players.every(p => p.isReady || p.id === players[0]?.id);
    const enoughPlayers = players.length >= 2;

    players.forEach((player, index) => {
        const isCurrentPlayer = player.id === currentUser.id;
        const el = document.createElement('div');
        el.className = `player-item ${isCurrentPlayer ? 'current-player' : ''}`;

        const avatarUrl = player.photoUrl;
        const initials = (player.firstName?.[0] || player.username?.[0] || '?').toUpperCase();

        el.innerHTML = `
            <div class="player-avatar">
                ${avatarUrl ? `<img src="${avatarUrl}" alt="">` : initials}
            </div>
            <div class="player-info">
                <div class="player-name">${player.firstName || player.username} ${index === 0 ? '(Хост)' : ''}</div>
                <div class="player-status">${player.isReady ? 'Готов' : 'Не готов'}</div>
            </div>
            <div class="player-ready ${player.isReady ? 'ready' : ''}">
                ${player.isReady ? '✓' : ''}
            </div>
        `;
        container.appendChild(el);
    });

    // Обновляем кнопку готовности
    const readyBtn = document.getElementById('btn-ready');
    const currentPlayer = players.find(p => p.id === currentUser.id);
    if (currentPlayer) {
        readyBtn.classList.toggle('ready', currentPlayer.isReady);
    }

    // Обновляем кнопку старта (только для хоста)
    const startBtn = document.getElementById('btn-start-game');
    if (isHost) {
        startBtn.style.display = 'flex';
        startBtn.disabled = !(allReady && enoughPlayers);
    } else {
        startBtn.style.display = 'none';
    }
}

function initLobby() {
    // Кнопка готовности
    document.getElementById('btn-ready').addEventListener('click', () => {
        socket.emit('player-ready');
    });

    // Кнопка начала игры
    document.getElementById('btn-start-game').addEventListener('click', () => {
        socket.emit('start-game', (response) => {
            if (!response.success) {
                showNotification(response.error, 'error');
            }
        });
    });

    // Кнопка копирования кода
    document.getElementById('btn-copy-code').addEventListener('click', () => {
        copyToClipboard(currentRoomId);
    });

    // Кнопка поделиться
    document.getElementById('btn-share-room').addEventListener('click', () => {
        shareRoom();
    });

    // Кнопка выхода из лобби
    document.getElementById('btn-leave-lobby').addEventListener('click', () => {
        socket.emit('leave-room');
        currentRoomId = null;
        switchScreen('main-menu');
    });
}

// ==================== ПРИГЛАШЕНИЯ ====================
function inviteFriend() {
    const roomId = generateRoomCode();
    const inviteText = `🃏 Приглашаю тебя сыграть в Дурака!\n\nКод комнаты: ${roomId}\n\nПрисоединяйся! 👇`;

    if (tg.openTelegramLink) {
        // Создаём комнату сразу
        currentRoomId = roomId;
        if (!socket) initSocket();

        socket.emit('create-room', {
            roomId: roomId,
            userData: currentUser,
            gameMode: 'classic'
        }, (response) => {
            if (response.success) {
                // Отправляем приглашение через Telegram
                const shareUrl = `https://t.me/share/url?url=${encodeURIComponent(window.location.origin)}&text=${encodeURIComponent(inviteText)}`;
                tg.openTelegramLink(shareUrl);
                showLobby(roomId, response.gameState);
            }
        });
    } else {
        // Для тестирования
        showNotification('Функция доступна только в Telegram', 'info');
    }
}

function shareRoom() {
    const shareText = `🃏 Присоединяйся к игре в Дурака!\n\nКод комнаты: ${currentRoomId}`;
    
    if (tg.openTelegramLink) {
        const shareUrl = `https://t.me/share/url?url=${encodeURIComponent(window.location.origin)}&text=${encodeURIComponent(shareText)}`;
        tg.openTelegramLink(shareUrl);
    } else {
        copyToClipboard(currentRoomId);
    }
}

// ==================== ПРАВИЛА ====================
function initRules() {
    document.querySelector('#rules-screen .btn-back').addEventListener('click', () => {
        switchScreen('main-menu');
    });
}

// ==================== ИНИЦИАЛИЗАЦИЯ ====================
document.addEventListener('DOMContentLoaded', () => {
    // Показываем экран загрузки на 1.5 секунды
    setTimeout(() => {
        switchScreen('main-menu');
    }, 1500);

    initSocket();
    initMainMenu();
    initCreateRoom();
    initJoinRoom();
    initLobby();
    initRules();

    // Проверяем параметры URL (для приглашений)
    const urlParams = new URLSearchParams(window.location.search);
    const inviteRoomId = urlParams.get('room');
    if (inviteRoomId) {
        setTimeout(() => {
            document.getElementById('room-code-input').value = inviteRoomId;
            switchScreen('join-room-screen');
        }, 1600);
    }
});

// Обработка закрытия страницы
window.addEventListener('beforeunload', () => {
    if (socket && currentRoomId) {
        socket.emit('leave-room');
    }
});
