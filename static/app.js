const tg = window.Telegram?.WebApp;
if (tg) {
  tg.ready();
  tg.expand();
}

let botUsername = "";
let activeChat = null;
let chatPollTimer = null;
let tipsEnabled = true;
let santaTimer = null;
const openedFlipCards = new Set();

function hap(style = "light") {
  try {
    tg?.HapticFeedback?.impactOccurred(style);
  } catch (e) {}
}

function flash(msg) {
  const el = document.getElementById("toast");
  el.innerText = msg;
  el.classList.remove("hidden");
  clearTimeout(flash._t);
  flash._t = setTimeout(() => el.classList.add("hidden"), 2500);
}

function esc(str) {
  if (!str) return "";
  return String(str)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function formatDate(isoStr) {
  if (!isoStr) return "—";
  return isoStr.replace("T", " ");
}

function statusLabel(st) {
  const map = {
    OPEN: "Открыта",
    DRAWN: "Жеребьёвка прошла",
    FINISHED: "Завершена"
  };
  return map[st] || st;
}

function copyText(text) {
  hap();
  if (navigator.clipboard && navigator.clipboard.writeText) {
    navigator.clipboard.writeText(text)
      .then(() => flash("Скопировано!"))
      .catch(() => fallbackCopy(text));
  } else {
    fallbackCopy(text);
  }
}

function fallbackCopy(text) {
  const ta = document.createElement("textarea");
  ta.value = text;
  document.body.appendChild(ta);
  ta.select();
  document.execCommand("copy");
  document.body.removeChild(ta);
  flash("Скопировано!");
}

// Подсветка стеклянных карточек при движении пальца/курсора
document.addEventListener("pointermove", (e) => {
  const card = e.target.closest(".glass-card");
  if (!card) return;
  const r = card.getBoundingClientRect();
  card.style.setProperty("--x", `${e.clientX - r.left}px`);
  card.style.setProperty("--y", `${e.clientY - r.top}px`);
});

async function api(url, method = "GET", body = null) {
  const headers = { "Content-Type": "application/json" };
  if (tg?.initData) {
    headers["X-Telegram-Init-Data"] = tg.initData;
  }
  const res = await fetch(url, {
    method,
    headers,
    body: body ? JSON.stringify(body) : null
  });
  const data = await res.json();
  if (!res.ok) {
    throw new Error(data.detail || "Ошибка запроса");
  }
  return data;
}

// --- САНТА-ПОМОЩНИК ---
function santaSay(mood, text) {
  const btn = document.getElementById("santa-tap-btn");
  const bub = document.getElementById("santa-bubble");

  btn.className = "santa-btn m-" + mood;
  document.getElementById("santa-mouth-normal").classList.toggle("hidden", mood === "excited");
  document.getElementById("santa-mouth-excited").classList.toggle("hidden", mood !== "excited");
  document.getElementById("santa-eye-open").classList.toggle("hidden", mood === "wink");
  document.getElementById("santa-eye-wink").classList.toggle("hidden", mood !== "wink");
  document.getElementById("santa-hand-wave").classList.toggle("hidden", mood !== "idle");
  document.getElementById("santa-bell").classList.toggle("hidden", mood !== "remind");

  clearTimeout(santaTimer);
  if (tipsEnabled && text) {
    bub.innerText = text;
    bub.classList.remove("hidden");
    santaTimer = setTimeout(() => bub.classList.add("hidden"), 5500);
  } else {
    bub.classList.add("hidden");
  }
}

document.getElementById("santa-tap-btn").addEventListener("click", () => {
  hap("medium");
  const phrases = [
    "Подарок выбирают с душой, а не по бюджету 🎁",
    "Никому не говори, кто тебе выпал. Тсс! 🤫",
    "Укажи адрес ПВЗ или размер в пожеланиях — Санте будет проще 📦",
    "Олени уже в тренировочном лагере 🦌"
  ];
  const pick = phrases[Math.floor(Math.random() * phrases.length)];
  santaSay(Math.random() < 0.5 ? "wink" : "excited", pick);
});

document.getElementById("btn-toggle-tips").addEventListener("click", () => {
  hap();
  tipsEnabled = !tipsEnabled;
  document.getElementById("btn-toggle-tips").innerText = tipsEnabled ? "Подсказки: вкл" : "Подсказки: выкл";
  if (!tipsEnabled) {
    document.getElementById("santa-bubble").classList.add("hidden");
  } else {
    santaSay("idle", "Подсказки снова включены! 🎅");
  }
});

// --- НАВИГАЦИЯ ---
function switchTab(tabName) {
  hap();
  if (chatPollTimer) {
    clearInterval(chatPollTimer);
    chatPollTimer = null;
  }

  document.body.classList.toggle("in-chat", tabName === "chat-room");

  document.querySelectorAll(".nav-btn").forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.tab === tabName);
  });

  document.querySelectorAll(".view").forEach((v) => v.classList.add("hidden"));
  document.getElementById(`view-${tabName}`).classList.remove("hidden");

  if (tabName === "create") {
    document.getElementById("create-step-1").classList.remove("hidden");
    document.getElementById("create-step-2").classList.add("hidden");
    document.getElementById("create-success").classList.add("hidden");
    santaSay("idle", "Создай комнату и укажи дату жеребьёвки: я напомню вовремя!");
  } else if (tabName === "join") {
    santaSay("wink", "Введи 6-значный код комнаты или вставь ссылку-приглашение 🔑");
  } else if (tabName === "rooms") {
    santaSay("remind", "Не забывай обновлять статус подарка, чтобы всё прошло гладко 🔔");
    loadMyRooms();
  } else if (tabName === "chats") {
    santaSay("wink", "Тут можно анонимно уточнить детали у подопечного или Санты 🤫");
    loadChats();
  }
}

document.querySelectorAll(".nav-btn").forEach((btn) => {
  btn.addEventListener("click", () => switchTab(btn.dataset.tab));
});

// Уведомления и разблокировка бота
document.getElementById("btn-enable-notify").addEventListener("click", () => {
  hap("medium");
  const openBotChat = () => {
    if (tg?.openTelegramLink && botUsername) {
      tg.openTelegramLink(`https://t.me/${botUsername}?start=unblock`);
    } else {
      flash("Откройте чат с ботом и нажмите «Перезапустить»");
    }
  };

  if (tg?.requestWriteAccess) {
    tg.requestWriteAccess(async (allowed) => {
      if (allowed) {
        await api("/api/write-access", "POST");
        document.getElementById("notify-banner").classList.add("hidden");
        flash("Бот разблокирован! Вам придут сообщения 🔔");
        santaSay("excited", "Отлично! Теперь уведомления снова придут 🔔");
      } else {
        openBotChat();
      }
    });
  } else {
    openBotChat();
  }
});

// --- 1. СОЗДАНИЕ КОМНАТЫ ---
document.getElementById("btn-to-step-2").addEventListener("click", () => {
  const title = document.getElementById("c-title").value.trim();
  const drawDate = document.getElementById("c-draw-date").value;
  const exchangeDate = document.getElementById("c-exchange-date").value;
  const budget = document.getElementById("c-budget").value.trim();

  if (!title || !drawDate || !exchangeDate || !budget) {
    return flash("Заполните название, обе даты и бюджет");
  }
  hap();
  document.getElementById("create-step-1").classList.add("hidden");
  document.getElementById("create-step-2").classList.remove("hidden");
  santaSay("wink", "Теперь заполни свои пожелания — ты тоже участвуешь как Участник 1!");
});

document.getElementById("btn-back-step-1").addEventListener("click", () => {
  hap();
  document.getElementById("create-step-2").classList.add("hidden");
  document.getElementById("create-step-1").classList.remove("hidden");
});

document.getElementById("btn-submit-room").addEventListener("click", async () => {
  try {
    hap("medium");
    const roomTitle = document.getElementById("c-title").value.trim();
    const payload = {
      title: roomTitle,
      draw_date: document.getElementById("c-draw-date").value,
      exchange_date: document.getElementById("c-exchange-date").value,
      budget: document.getElementById("c-budget").value,
      theme: document.getElementById("c-theme").value,
      want_text: document.getElementById("c-want").value,
      dont_want_text: document.getElementById("c-dont-want").value,
      extra_info: document.getElementById("c-extra").value
    };
    const res = await api("/api/rooms", "POST", payload);
    const inviteLink = `https://t.me/${botUsername}?startapp=${res.code}`;

    document.getElementById("created-code").innerText = res.code;
    document.getElementById("created-link").innerText = inviteLink;
    document.getElementById("btn-copy-link").onclick = () => copyText(inviteLink);
    document.getElementById("btn-share-link").onclick = () => {
      hap();
      const shareText = `Играем в Тайного Санту: «${roomTitle}»! Код: ${res.code}`;
      if (tg?.openTelegramLink) {
        tg.openTelegramLink(
          `https://t.me/share/url?url=${encodeURIComponent(inviteLink)}&text=${encodeURIComponent(shareText)}`
        );
      } else {
        copyText(inviteLink);
      }
    };

    document.getElementById("create-step-2").classList.add("hidden");
    document.getElementById("create-success").classList.remove("hidden");
    santaSay("excited", "Ура! Зови друзей по ссылке — для старта нужно минимум 3 человека 🎉");

    ["c-title", "c-draw-date", "c-exchange-date", "c-budget", "c-theme", "c-want", "c-dont-want", "c-extra"]
      .forEach((id) => (document.getElementById(id).value = ""));
  } catch (e) {
    flash(e.message);
  }
});

document.getElementById("btn-go-my-rooms").addEventListener("click", () => switchTab("rooms"));

// --- 2. ВХОД В КОМНАТУ ---
function extractCode(raw) {
  const m = raw.match(/startapp=([A-Za-z0-9]+)/);
  const clean = m ? m[1] : raw;
  return clean.trim().toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 6);
}

async function previewRoomByCode(rawCode) {
  const code = extractCode(rawCode);
  document.getElementById("j-code").value = code;
  if (code.length !== 6) return flash("Введите 6-значный код комнаты");

  try {
    hap();
    const info = await api(`/api/rooms/preview/${code}`);
    document.getElementById("p-title").innerText = info.title;
    document.getElementById("p-budget").innerText = info.budget;
    document.getElementById("p-theme").innerText = info.theme || "Без тематики";
    document.getElementById("p-draw-date").innerText = formatDate(info.draw_date);
    document.getElementById("p-exchange-date").innerText = formatDate(info.exchange_date);

    document.getElementById("join-preview").classList.remove("hidden");
    document.getElementById("join-already-msg").classList.toggle("hidden", !info.already_joined);
    document.getElementById("join-form-fields").classList.toggle("hidden", info.already_joined);
    santaSay("idle", "Комната найдена! Заполни вишлист и вступай в игру 🎁");
  } catch (e) {
    document.getElementById("join-preview").classList.add("hidden");
    flash(e.message);
  }
}

document.getElementById("btn-find-room").addEventListener("click", () => {
  previewRoomByCode(document.getElementById("j-code").value);
});

document.getElementById("btn-join-room").addEventListener("click", async () => {
  const code = extractCode(document.getElementById("j-code").value);
  try {
    hap("medium");
    await api(`/api/rooms/${code}/join`, "POST", {
      want_text: document.getElementById("j-want").value,
      dont_want_text: document.getElementById("j-dont-want").value,
      extra_info: document.getElementById("j-extra").value
    });
    flash("Вы вступили в комнату!");
    switchTab("rooms");
    setRoomsSubtab("joined");
    santaSay("excited", "Ты в игре! Ждём жеребьёвку 🎉");
  } catch (e) {
    flash(e.message);
  }
});

// --- 3. МОИ КОМНАТЫ ---
function setRoomsSubtab(subtab) {
  hap();
  const isJoined = subtab === "joined";
  document.getElementById("subtab-created").classList.toggle("active", !isJoined);
  document.getElementById("subtab-joined").classList.toggle("active", isJoined);
  document.getElementById("pill-slider").style.transform = isJoined ? "translateX(100%)" : "translateX(0%)";
  document.getElementById("list-created").classList.toggle("hidden", isJoined);
  document.getElementById("list-joined").classList.toggle("hidden", !isJoined);
}

document.getElementById("subtab-created").addEventListener("click", () => setRoomsSubtab("created"));
document.getElementById("subtab-joined").addEventListener("click", () => setRoomsSubtab("joined"));

async function loadMyRooms() {
  try {
    const data = await api("/api/my-rooms");
    renderCreatedRooms(data.created, data.joined);
    renderJoinedRooms(data.joined);
  } catch (e) {
    flash(e.message);
  }
}

function renderCreatedRooms(created, joined) {
  const container = document.getElementById("list-created");
  if (!created.length) {
    container.innerHTML = '<div class="glass-card muted">Вы ещё не создали ни одной комнаты.</div>';
    return;
  }

  const myWishByRoom = {};
  joined.forEach((j) => {
    myWishByRoom[j.id] = j;
  });

  container.innerHTML = created.map((r) => {
    const isOpen = r.status === "OPEN";
    const count = r.participants.length;
    const myPart = myWishByRoom[r.id] || {};
    const inviteLink = `https://t.me/${botUsername}?startapp=${r.code}`;

    const partsHtml = r.participants.map((p) => `
      <div class="anon-row">
        <strong>Участник ${p.anon_number}</strong>
        <div class="anon-statuses">
          <span>Подарок: <b>${esc(p.giver_status)}</b></span>
          <span>Получение: <b>${esc(p.receiver_status)}</b></span>
        </div>
      </div>
    `).join("");

    return `
      <div class="glass-card">
        <div class="room-head">
          <div class="room-title">${esc(r.title)}</div>
          <span class="status-badge">${statusLabel(r.status)}</span>
        </div>

        <div class="info-grid">
          <div class="info-pill"><span>Код комнаты</span><strong>${esc(r.code)}</strong></div>
          <div class="info-pill"><span>Бюджет</span><strong>${esc(r.budget)}</strong></div>
          <div class="info-pill"><span>Жеребьёвка</span><strong>${formatDate(r.draw_date)}</strong></div>
          <div class="info-pill"><span>Вручение</span><strong>${formatDate(r.exchange_date)}</strong></div>
        </div>

        <button type="button" class="ghost-btn" style="width:100%; margin-top:6px;" onclick="copyText('${inviteLink}')">
          Скопировать ссылку-приглашение ⧉
        </button>

        ${isOpen ? `
          <button type="button" class="gold-btn" style="margin-top:8px;" ${count < 3 ? "disabled" : ""} onclick="drawNow('${r.code}')">
            ${count < 3 ? `Нужно ещё ${3 - count} чел. для старта` : "Провести жеребьёвку сейчас"}
          </button>
          <button type="button" class="ghost-btn" style="width:100%; margin-top:8px;" onclick="toggleEditRoom('${r.code}')">
            Редактировать параметры комнаты
          </button>
          <div id="edit-box-${r.code}" class="hidden" style="margin-top:8px;">
            <label class="field-label">Название</label>
            <input class="field-input" type="text" id="ed-title-${r.code}" value="${esc(r.title)}" />
            <label class="field-label">Дата жеребьёвки</label>
            <input class="field-input" type="datetime-local" id="ed-draw-${r.code}" value="${esc(r.draw_date)}" />
            <label class="field-label">Дата вручения</label>
            <input class="field-input" type="datetime-local" id="ed-ex-${r.code}" value="${esc(r.exchange_date)}" />
            <label class="field-label">Бюджет</label>
            <input class="field-input" type="text" id="ed-budget-${r.code}" value="${esc(r.budget)}" />
            <label class="field-label">Тематика</label>
            <input class="field-input" type="text" id="ed-theme-${r.code}" value="${esc(r.theme)}" />
            <button type="button" class="gold-btn" style="margin-top:10px;" onclick="saveRoomEdit('${r.code}')">
              Сохранить изменения
            </button>
          </div>
        ` : ""}

        <hr class="divider" />
        <div class="sub-heading">Анонимный список участников (${count})</div>
        <div>${partsHtml}</div>

        <hr class="divider" />
        <div class="sub-heading">Мои пожелания в этой комнате</div>
        <label class="field-label">Чего хочу</label>
        <textarea class="field-input" id="cr-want-${r.code}" rows="2">${esc(myPart.want_text)}</textarea>
        <label class="field-label">Чего не хочу</label>
        <textarea class="field-input" id="cr-dont-${r.code}" rows="2">${esc(myPart.dont_want_text)}</textarea>
        <label class="field-label">Доп. информация</label>
        <textarea class="field-input" id="cr-extra-${r.code}" rows="2">${esc(myPart.extra_info)}</textarea>
        <button type="button" class="ghost-btn" style="width:100%; margin-top:8px;" onclick="saveWishlist('${r.code}', 'cr')">
          Сохранить мои пожелания
        </button>

        <hr class="divider" />
        <button type="button" class="red-btn" onclick="deleteRoom('${r.code}')">Удалить комнату</button>
      </div>
    `;
  }).join("");
}

function renderJoinedRooms(joined) {
  const container = document.getElementById("list-joined");
  if (!joined.length) {
    container.innerHTML = '<div class="glass-card muted">Вы пока не участвуете ни в одной комнате.</div>';
    return;
  }

  container.innerHTML = joined.map((r) => {
    const isFlipped = openedFlipCards.has(r.code);
    const wardInitial = r.ward?.first_name ? esc(r.ward.first_name[0].toUpperCase()) : "?";

    const wardHtml = r.ward ? `
      <div class="flip beam" onclick="toggleFlipCard('${r.code}')">
        <div id="flip-inner-${r.code}" class="fi ${isFlipped ? "on" : ""}">
          <div class="face front-face">
            <div class="logo" style="font-size:28px;">Ваш<br/>получатель</div>
            <div class="muted" style="margin-top:8px;">Нажмите на карточку, чтобы открыть</div>
          </div>
          <div class="face back-face">
            <div class="ward-top">
              <div class="avatar" style="width:44px; height:44px;">${wardInitial}</div>
              <div>
                <div class="logo" style="font-size:20px;">${esc(r.ward.first_name)}</div>
                <div style="font-size:12px; color:var(--gold);">
                  ${r.ward.username ? `@${esc(r.ward.username)} · ` : ""}бюджет: ${esc(r.budget)}
                </div>
              </div>
            </div>
            <div class="ward-row"><span>Чего хочет:</span>${esc(r.ward.want_text) || "не указано"}</div>
            <div class="ward-row"><span>Чего не дарить:</span>${esc(r.ward.dont_want_text) || "не указано"}</div>
            <div class="ward-row"><span>Доп. информация:</span>${esc(r.ward.extra_info) || "нет"}</div>
          </div>
        </div>
      </div>

      <label class="field-label">Мой статус подготовки подарка</label>
      <select class="field-input" onchange="updateMyStatus('${r.code}', 'giver', this.value)">
        <option value="в процессе" ${r.giver_status === "в процессе" ? "selected" : ""}>В процессе</option>
        <option value="готов" ${r.giver_status === "готов" ? "selected" : ""}>Готов</option>
        <option value="подарил" ${r.giver_status === "подарил" ? "selected" : ""}>Подарил</option>
      </select>

      <label class="field-label">Мой статус получения подарка</label>
      <select class="field-input" onchange="updateMyStatus('${r.code}', 'receiver', this.value)">
        <option value="ожидаю" ${r.receiver_status === "ожидаю" ? "selected" : ""}>Ожидаю</option>
        <option value="получил" ${r.receiver_status === "получил" ? "selected" : ""}>Получил</option>
      </select>
    ` : `<div class="gold-notice">Жеребьёвка ещё не проведена (${formatDate(r.draw_date)}).</div>`;

    return `
      <div class="glass-card">
        <div class="room-head">
          <div class="room-title">${esc(r.title)}</div>
          <span class="status-badge">${statusLabel(r.status)}</span>
        </div>
        <div class="muted">
          Бюджет: ${esc(r.budget)} ${r.theme ? `· Тема: ${esc(r.theme)}` : ""}<br/>
          Вручение подарков: ${formatDate(r.exchange_date)}
        </div>

        ${wardHtml}

        <hr class="divider" />
        <div class="sub-heading">Мои пожелания</div>
        <label class="field-label">Чего бы я хотел</label>
        <textarea class="field-input" id="jn-want-${r.code}" rows="2">${esc(r.want_text)}</textarea>
        <label class="field-label">Чего бы не хотел</label>
        <textarea class="field-input" id="jn-dont-${r.code}" rows="2">${esc(r.dont_want_text)}</textarea>
        <label class="field-label">Дополнительная информация</label>
        <textarea class="field-input" id="jn-extra-${r.code}" rows="2">${esc(r.extra_info)}</textarea>
        <button type="button" class="gold-btn" style="margin-top:10px;" onclick="saveWishlist('${r.code}', 'jn')">
          Сохранить пожелания
        </button>
      </div>
    `;
  }).join("");
}

window.toggleFlipCard = (code) => {
  hap("heavy");
  const el = document.getElementById(`flip-inner-${code}`);
  if (!el) return;
  if (openedFlipCards.has(code)) {
    openedFlipCards.delete(code);
    el.classList.remove("on");
  } else {
    openedFlipCards.add(code);
    el.classList.add("on");
    santaSay("excited", "Тайный получатель открыт! Только никому ни слова 🤫");
  }
};

window.toggleEditRoom = (code) => {
  hap();
  document.getElementById(`edit-box-${code}`).classList.toggle("hidden");
};

window.saveRoomEdit = async (code) => {
  try {
    hap();
    await api(`/api/rooms/${code}`, "PUT", {
      title: document.getElementById(`ed-title-${code}`).value,
      draw_date: document.getElementById(`ed-draw-${code}`).value,
      exchange_date: document.getElementById(`ed-ex-${code}`).value,
      budget: document.getElementById(`ed-budget-${code}`).value,
      theme: document.getElementById(`ed-theme-${code}`).value
    });
    flash("Параметры комнаты обновлены");
    loadMyRooms();
  } catch (e) {
    flash(e.message);
  }
};

window.drawNow = async (code) => {
  if (!confirm("Запустить жеребьёвку прямо сейчас? После этого новые участники не смогут войти.")) return;
  try {
    hap("heavy");
    await api(`/api/rooms/${code}/draw`, "POST");
    flash("Жеребьёвка проведена!");
    santaSay("excited", "Жеребьёвка прошла! Загляни во вкладку «Где я участвую» 🎁");
    loadMyRooms();
  } catch (e) {
    flash(e.message);
  }
};

window.deleteRoom = async (code) => {
  if (!confirm("Точно удалить эту комнату? Все данные и чаты в ней исчезнут.")) return;
  try {
    hap("medium");
    await api(`/api/rooms/${code}`, "DELETE");
    flash("Комната удалена");
    loadMyRooms();
  } catch (e) {
    flash(e.message);
  }
};

window.saveWishlist = async (code, prefix) => {
  try {
    hap();
    await api(`/api/rooms/${code}/wishlist`, "PUT", {
      want_text: document.getElementById(`${prefix}-want-${code}`).value,
      dont_want_text: document.getElementById(`${prefix}-dont-${code}`).value,
      extra_info: document.getElementById(`${prefix}-extra-${code}`).value
    });
    flash("Пожелания сохранены!");
  } catch (e) {
    flash(e.message);
  }
};

window.updateMyStatus = async (code, kind, val) => {
  try {
    hap();
    const body = kind === "giver" ? { giver_status: val } : { receiver_status: val };
    await api(`/api/rooms/${code}/status`, "PUT", body);
    flash("Статус обновлён");
  } catch (e) {
    flash(e.message);
  }
};

// --- 4. ЧАТЫ ---
async function loadChats() {
  const box = document.getElementById("chats-list");
  try {
    const dialogs = await api("/api/chats");
    if (!dialogs.length) {
      box.innerHTML = '<div class="muted">Чаты появятся после того, как пройдёт жеребьёвка хотя бы в одной комнате.</div>';
      return;
    }

    box.innerHTML = dialogs.map((d) => `
      <div class="chat-item" onclick="openChat(${d.room_id}, '${d.chat_type}', '${esc(d.title)}')">
        <strong>${esc(d.title)}</strong>
        <span style="color:var(--gold); font-weight:700;">→</span>
      </div>
    `).join("");
  } catch (e) {
    box.innerHTML = `<div class="muted">${esc(e.message)}</div>`;
  }
}

window.openChat = async (roomId, chatType, title) => {
  hap();
  activeChat = { roomId, chatType, title };
  document.body.classList.add("in-chat");
  document.querySelectorAll(".view").forEach((v) => v.classList.add("hidden"));
  document.getElementById("view-chat-room").classList.remove("hidden");
  document.getElementById("chat-header-title").innerText = title;

  await fetchChatMessages();
  if (chatPollTimer) clearInterval(chatPollTimer);
  chatPollTimer = setInterval(fetchChatMessages, 4000);
};

async function fetchChatMessages() {
  if (!activeChat) return;
  try {
    const msgs = await api(`/api/chats/${activeChat.roomId}/${activeChat.chatType}`);
    const box = document.getElementById("chat-messages");
    if (!msgs.length) {
      box.innerHTML = '<div class="muted" style="text-align:center; margin-top:24px;">Сообщений пока нет. Напишите первым!</div>';
      return;
    }
    box.innerHTML = msgs.map((m) => `
      <div class="msg-bubble ${m.is_mine ? "msg-mine" : "msg-partner"}">
        ${esc(m.text)}
        <span class="msg-time">${esc(m.created_at)}</span>
      </div>
    `).join("");
    box.scrollTop = box.scrollHeight;
  } catch (e) {
    console.error(e);
  }
}

document.getElementById("btn-chat-back").addEventListener("click", () => {
  activeChat = null;
  switchTab("chats");
});

document.getElementById("chat-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  if (!activeChat) return;
  const input = document.getElementById("chat-input");
  const text = input.value.trim();
  if (!text) return;

  hap();
  input.value = "";
  try {
    await api(`/api/chats/${activeChat.roomId}/${activeChat.chatType}`, "POST", { text });
    await fetchChatMessages();
  } catch (err) {
    flash(err.message);
  }
});

// --- ИНИЦИАЛИЗАЦИЯ ---
async function bootstrap() {
  try {
    const me = await api("/api/me");
    botUsername = me.bot_username || "";

    if (me.user) {
      const firstName = me.user.first_name || "Участник";
      document.getElementById("user-greeting").innerText = `Привет, ${firstName}`;
      document.getElementById("user-avatar").innerText = firstName[0].toUpperCase();
      if (me.user.can_message === 0) {
        document.getElementById("notify-banner").classList.remove("hidden");
      }
    }

    const urlParams = new URLSearchParams(window.location.search);
    const startCode = tg?.initDataUnsafe?.start_param || urlParams.get("startapp");
    if (startCode) {
      switchTab("join");
      await previewRoomByCode(startCode);
    } else {
      santaSay("idle", "Привет! Я Санта 🎅 Создай комнату или войди по коду");
    }
  } catch (e) {
    flash(e.message);
  }
}

document.addEventListener("visibilitychange", async () => {
  if (document.hidden) return;
  const banner = document.getElementById("notify-banner");
  if (!banner || banner.classList.contains("hidden")) return;
  try {
    const me = await api("/api/me");
    if (me.user && me.user.can_message === 1) {
      banner.classList.add("hidden");
      flash("Бот разблокирован! Вам придут сообщения 🔔");
    }
  } catch (e) {}
});

bootstrap();

// --- АНИМАЦИЯ СНЕГА НА CANVAS ---
(function initSnow() {
  const canvas = document.getElementById("snow");
  if (!canvas || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  const ctx = canvas.getContext("2d");

  let w, h;
  const resize = () => {
    w = canvas.width = window.innerWidth;
    h = canvas.height = window.innerHeight;
  };
  resize();
  window.addEventListener("resize", resize);

  const flakes = Array.from({ length: 65 }, () => ({
    x: Math.random() * w,
    y: Math.random() * h,
    r: Math.random() * 2 + 0.6,
    v: Math.random() * 0.55 + 0.25,
    s: Math.random() * Math.PI * 2
  }));

  function draw() {
    if (!document.hidden) {
      ctx.clearRect(0, 0, w, h);
      ctx.fillStyle = "rgba(255, 255, 255, 0.65)";
      flakes.forEach((f) => {
        f.y += f.v;
        f.s += 0.01;
        f.x += Math.sin(f.s) * 0.3;
        if (f.y > h) {
          f.y = -5;
          f.x = Math.random() * w;
        }
        ctx.beginPath();
        ctx.arc(f.x, f.y, f.r, 0, Math.PI * 2);
        ctx.fill();
      });
    }
    requestAnimationFrame(draw);
  }
  draw();
})();