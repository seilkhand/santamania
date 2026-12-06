const tg = window.Telegram?.WebApp;
if (tg) {
  tg.ready();
  tg.expand();
}

let botUsername = "";
let currentRoomsSubtab = "created";
let activeChat = null;
let chatPollTimer = null;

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
  if (navigator.clipboard && navigator.clipboard.writeText) {
    navigator.clipboard.writeText(text).then(() => alert("Скопировано!")).catch(() => fallbackCopy(text));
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
  alert("Скопировано!");
}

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

function switchTab(tabName) {
  if (chatPollTimer) {
    clearInterval(chatPollTimer);
    chatPollTimer = null;
  }

  document.querySelectorAll(".nav-btn").forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.tab === tabName);
  });

  document.querySelectorAll(".view").forEach((v) => v.classList.add("hidden"));
  document.getElementById(`view-${tabName}`).classList.remove("hidden");

  if (tabName === "create") {
    document.getElementById("create-step-1").classList.remove("hidden");
    document.getElementById("create-step-2").classList.add("hidden");
    document.getElementById("create-success").classList.add("hidden");
  } else if (tabName === "rooms") {
    loadMyRooms();
  } else if (tabName === "chats") {
    loadChats();
  }
}

document.querySelectorAll(".nav-btn").forEach((btn) => {
  btn.addEventListener("click", () => switchTab(btn.dataset.tab));
});

document.getElementById("btn-enable-notify").addEventListener("click", () => {
  if (tg?.requestWriteAccess) {
    tg.requestWriteAccess(async (allowed) => {
      if (allowed) {
        await api("/api/write-access", "POST");
        document.getElementById("notify-banner").classList.add("hidden");
      }
    });
  } else if (tg?.openTelegramLink && botUsername) {
    tg.openTelegramLink(`https://t.me/${botUsername}?start=notify`);
  }
});

document.getElementById("btn-to-step-2").addEventListener("click", () => {
  const title = document.getElementById("c-title").value.trim();
  const drawDate = document.getElementById("c-draw-date").value;
  const exchangeDate = document.getElementById("c-exchange-date").value;
  const budget = document.getElementById("c-budget").value.trim();

  if (!title || !drawDate || !exchangeDate || !budget) {
    return alert("Заполните название, обе даты и бюджет");
  }
  document.getElementById("create-step-1").classList.add("hidden");
  document.getElementById("create-step-2").classList.remove("hidden");
});

document.getElementById("btn-back-step-1").addEventListener("click", () => {
  document.getElementById("create-step-2").classList.add("hidden");
  document.getElementById("create-step-1").classList.remove("hidden");
});

document.getElementById("btn-submit-room").addEventListener("click", async () => {
  try {
    const payload = {
      title: document.getElementById("c-title").value,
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

    document.getElementById("create-step-2").classList.add("hidden");
    document.getElementById("create-success").classList.remove("hidden");

    ["c-title", "c-draw-date", "c-exchange-date", "c-budget", "c-theme", "c-want", "c-dont-want", "c-extra"]
      .forEach((id) => (document.getElementById(id).value = ""));
  } catch (e) {
    alert(e.message);
  }
});

document.getElementById("btn-go-my-rooms").addEventListener("click", () => switchTab("rooms"));

async function previewRoomByCode(rawCode) {
  const code = rawCode.trim().toUpperCase();
  if (!code) return alert("Введите код комнаты");

  try {
    const info = await api(`/api/rooms/preview/${code}`);
    document.getElementById("p-title").innerText = info.title;
    document.getElementById("p-budget").innerText = info.budget;
    document.getElementById("p-theme").innerText = info.theme || "Без тематики";
    document.getElementById("p-draw-date").innerText = formatDate(info.draw_date);
    document.getElementById("p-exchange-date").innerText = formatDate(info.exchange_date);

    document.getElementById("join-preview").classList.remove("hidden");
    document.getElementById("join-already-msg").classList.toggle("hidden", !info.already_joined);
    document.getElementById("join-form-fields").classList.toggle("hidden", info.already_joined);
  } catch (e) {
    document.getElementById("join-preview").classList.add("hidden");
    alert(e.message);
  }
}

document.getElementById("btn-find-room").addEventListener("click", () => {
  previewRoomByCode(document.getElementById("j-code").value);
});

document.getElementById("btn-join-room").addEventListener("click", async () => {
  const code = document.getElementById("j-code").value.trim().toUpperCase();
  try {
    await api(`/api/rooms/${code}/join`, "POST", {
      want_text: document.getElementById("j-want").value,
      dont_want_text: document.getElementById("j-dont-want").value,
      extra_info: document.getElementById("j-extra").value
    });
    alert("Вы успешно вступили в комнату!");
    switchTab("rooms");
    setRoomsSubtab("joined");
  } catch (e) {
    alert(e.message);
  }
});

function setRoomsSubtab(subtab) {
  currentRoomsSubtab = subtab;
  document.getElementById("subtab-created").classList.toggle("active", subtab === "created");
  document.getElementById("subtab-joined").classList.toggle("active", subtab === "joined");
  document.getElementById("list-created").classList.toggle("hidden", subtab !== "created");
  document.getElementById("list-joined").classList.toggle("hidden", subtab !== "joined");
  loadMyRooms();
}

document.getElementById("subtab-created").addEventListener("click", () => setRoomsSubtab("created"));
document.getElementById("subtab-joined").addEventListener("click", () => setRoomsSubtab("joined"));

async function loadMyRooms() {
  try {
    const data = await api("/api/my-rooms");
    renderCreatedRooms(data.created, data.joined);
    renderJoinedRooms(data.joined);
  } catch (e) {
    alert(e.message);
  }
}

function renderCreatedRooms(created, joined) {
  const container = document.getElementById("list-created");
  if (!created.length) {
    container.innerHTML = '<div class="card muted">Вы ещё не создали ни одной комнаты.</div>';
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
        <div class="statuses">
          <span>Подарок: <b>${esc(p.giver_status)}</b></span>
          <span>Получение: <b>${esc(p.receiver_status)}</b></span>
        </div>
      </div>
    `).join("");

    return `
      <div class="card">
        <div class="room-header">
          <strong>${esc(r.title)}</strong>
          <span class="badge">${statusLabel(r.status)}</span>
        </div>
        <div class="muted" style="margin-bottom:8px;">
          Код: <b>${esc(r.code)}</b> · Бюджет: ${esc(r.budget)}<br/>
          Жеребьёвка: ${formatDate(r.draw_date)} · Вручение: ${formatDate(r.exchange_date)}
        </div>

        <button type="button" class="secondary-btn" onclick="copyText('${inviteLink}')">
          Скопировать ссылку-приглашение
        </button>

        ${isOpen ? `
          <button type="button" class="primary-btn" ${count < 3 ? "disabled" : ""} onclick="drawNow('${r.code}')">
            ${count < 3 ? `Нужно ещё ${3 - count} чел. для жеребьёвки` : "Запустить жеребьёвку раньше"}
          </button>
          <button type="button" class="secondary-btn" onclick="toggleEditRoom('${r.code}')">
            Редактировать параметры комнаты
          </button>
          <div id="edit-box-${r.code}" class="hidden" style="margin-top:10px;">
            <label>Название</label>
            <input type="text" id="ed-title-${r.code}" value="${esc(r.title)}" />
            <label>Дата жеребьёвки</label>
            <input type="datetime-local" id="ed-draw-${r.code}" value="${esc(r.draw_date)}" />
            <label>Дата вручения</label>
            <input type="datetime-local" id="ed-ex-${r.code}" value="${esc(r.exchange_date)}" />
            <label>Бюджет</label>
            <input type="text" id="ed-budget-${r.code}" value="${esc(r.budget)}" />
            <label>Тематика</label>
            <input type="text" id="ed-theme-${r.code}" value="${esc(r.theme)}" />
            <button type="button" class="primary-btn" onclick="saveRoomEdit('${r.code}')">Сохранить изменения</button>
          </div>
        ` : ""}

        <hr />
        <h3>Участники (${count})</h3>
        <div>${partsHtml}</div>

        <hr />
        <h3>Мои пожелания в этой комнате</h3>
        <label>Чего хочу</label>
        <textarea id="cr-want-${r.code}" rows="2">${esc(myPart.want_text)}</textarea>
        <label>Чего не хочу</label>
        <textarea id="cr-dont-${r.code}" rows="2">${esc(myPart.dont_want_text)}</textarea>
        <label>Доп. информация</label>
        <textarea id="cr-extra-${r.code}" rows="2">${esc(myPart.extra_info)}</textarea>
        <button type="button" class="secondary-btn" onclick="saveWishlist('${r.code}', 'cr')">
          Сохранить мои пожелания
        </button>

        <hr />
        <button type="button" class="danger-btn" onclick="deleteRoom('${r.code}')">Удалить комнату</button>
      </div>
    `;
  }).join("");
}

function renderJoinedRooms(joined) {
  const container = document.getElementById("list-joined");
  if (!joined.length) {
    container.innerHTML = '<div class="card muted">Вы пока не участвуете ни в одной комнате.</div>';
    return;
  }

  container.innerHTML = joined.map((r) => {
    const wardHtml = r.ward ? `
      <div class="ward-card">
        <div style="font-size:12px; color:var(--hint);">Ваш подопечный:</div>
        <div style="font-size:17px; font-weight:700; margin:4px 0;">
          ${esc(r.ward.first_name)} ${r.ward.username ? `(@${esc(r.ward.username)})` : ""}
        </div>
        <div><strong>Хочет:</strong> ${esc(r.ward.want_text) || "не указано"}</div>
        <div><strong>Не дарить:</strong> ${esc(r.ward.dont_want_text) || "не указано"}</div>
        <div><strong>Доп. инфа:</strong> ${esc(r.ward.extra_info) || "нет"}</div>
      </div>

      <label>Мой статус подготовки подарка:</label>
      <select onchange="updateMyStatus('${r.code}', 'giver', this.value)">
        <option value="в процессе" ${r.giver_status === "в процессе" ? "selected" : ""}>В процессе</option>
        <option value="готов" ${r.giver_status === "готов" ? "selected" : ""}>Готов</option>
        <option value="подарил" ${r.giver_status === "подарил" ? "selected" : ""}>Подарил</option>
      </select>

      <label>Мой статус получения подарка:</label>
      <select onchange="updateMyStatus('${r.code}', 'receiver', this.value)">
        <option value="ожидаю" ${r.receiver_status === "ожидаю" ? "selected" : ""}>Ожидаю</option>
        <option value="получил" ${r.receiver_status === "получил" ? "selected" : ""}>Получил</option>
      </select>
    ` : `<div class="notice">Жеребьёвка ещё не проведена (${formatDate(r.draw_date)}).</div>`;

    return `
      <div class="card">
        <div class="room-header">
          <strong>${esc(r.title)}</strong>
          <span class="badge">${statusLabel(r.status)}</span>
        </div>
        <div class="muted">
          Бюджет: ${esc(r.budget)} ${r.theme ? `· Тема: ${esc(r.theme)}` : ""}<br/>
          Вручение подарков: ${formatDate(r.exchange_date)}
        </div>

        ${wardHtml}

        <hr />
        <h3>Мои пожелания</h3>
        <label>Чего бы я хотел</label>
        <textarea id="jn-want-${r.code}" rows="2">${esc(r.want_text)}</textarea>
        <label>Чего бы не хотел</label>
        <textarea id="jn-dont-${r.code}" rows="2">${esc(r.dont_want_text)}</textarea>
        <label>Дополнительная информация</label>
        <textarea id="jn-extra-${r.code}" rows="2">${esc(r.extra_info)}</textarea>
        <button type="button" class="primary-btn" onclick="saveWishlist('${r.code}', 'jn')">
          Сохранить пожелания
        </button>
      </div>
    `;
  }).join("");
}

window.toggleEditRoom = (code) => {
  document.getElementById(`edit-box-${code}`).classList.toggle("hidden");
};

window.saveRoomEdit = async (code) => {
  try {
    await api(`/api/rooms/${code}`, "PUT", {
      title: document.getElementById(`ed-title-${code}`).value,
      draw_date: document.getElementById(`ed-draw-${code}`).value,
      exchange_date: document.getElementById(`ed-ex-${code}`).value,
      budget: document.getElementById(`ed-budget-${code}`).value,
      theme: document.getElementById(`ed-theme-${code}`).value
    });
    alert("Параметры комнаты обновлены");
    loadMyRooms();
  } catch (e) {
    alert(e.message);
  }
};

window.drawNow = async (code) => {
  if (!confirm("Запустить жеребьёвку прямо сейчас? После этого новые участники не смогут войти.")) return;
  try {
    await api(`/api/rooms/${code}/draw`, "POST");
    alert("Жеребьёвка проведена!");
    loadMyRooms();
  } catch (e) {
    alert(e.message);
  }
};

window.deleteRoom = async (code) => {
  if (!confirm("Точно удалить эту комнату? Все данные и чаты в ней исчезнут.")) return;
  try {
    await api(`/api/rooms/${code}`, "DELETE");
    loadMyRooms();
  } catch (e) {
    alert(e.message);
  }
};

window.saveWishlist = async (code, prefix) => {
  try {
    await api(`/api/rooms/${code}/wishlist`, "PUT", {
      want_text: document.getElementById(`${prefix}-want-${code}`).value,
      dont_want_text: document.getElementById(`${prefix}-dont-${code}`).value,
      extra_info: document.getElementById(`${prefix}-extra-${code}`).value
    });
    alert("Пожелания сохранены!");
  } catch (e) {
    alert(e.message);
  }
};

window.updateMyStatus = async (code, kind, val) => {
  try {
    const body = kind === "giver" ? { giver_status: val } : { receiver_status: val };
    await api(`/api/rooms/${code}/status`, "PUT", body);
  } catch (e) {
    alert(e.message);
  }
};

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
        <span>${esc(d.title)}</span>
        <span class="muted">→</span>
      </div>
    `).join("");
  } catch (e) {
    box.innerHTML = `<div class="muted">${esc(e.message)}</div>`;
  }
}

window.openChat = async (roomId, chatType, title) => {
  activeChat = { roomId, chatType, title };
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
      box.innerHTML = '<div class="muted" style="text-align:center; margin-top:20px;">Сообщений пока нет. Напишите первым!</div>';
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

  input.value = "";
  try {
    await api(`/api/chats/${activeChat.roomId}/${activeChat.chatType}`, "POST", { text });
    await fetchChatMessages();
  } catch (err) {
    alert(err.message);
  }
});

async function bootstrap() {
  try {
    const me = await api("/api/me");
    botUsername = me.bot_username || "";
    if (me.user && me.user.can_message === 0) {
      document.getElementById("notify-banner").classList.remove("hidden");
    }

    const urlParams = new URLSearchParams(window.location.search);
    const startCode = tg?.initDataUnsafe?.start_param || urlParams.get("startapp");
    if (startCode) {
      switchTab("join");
      document.getElementById("j-code").value = startCode.toUpperCase();
      await previewRoomByCode(startCode);
    }
  } catch (e) {
    alert(e.message);
  }
}

bootstrap();