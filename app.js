const state = {
  token: localStorage.getItem("delato-token") || "",
  me: null,
  users: [],
  selectedUserId: null,
  messages: [],
  mode: "login",
  activeTab: "people",
  previousTab: "people",
  profileUserId: null,
  typingTimer: null,
  searchTimer: null,
};

let socket = null;

const elements = {
  authScreen: document.getElementById("auth-screen"),
  messengerScreen: document.getElementById("messenger-screen"),
  tabsNav: document.getElementById("tabs-nav"),
  navTabs: document.querySelectorAll(".nav-tab"),
  currentUser: document.getElementById("current-user"),
  userName: document.getElementById("user-name"),
  userHandle: document.getElementById("user-handle"),
  myAvatar: document.getElementById("my-avatar"),
  logout: document.getElementById("logout"),
  authForm: document.getElementById("auth-form"),
  authError: document.getElementById("auth-error"),
  authSubmit: document.getElementById("auth-submit"),
  email: document.getElementById("email"),
  name: document.getElementById("name"),
  nameField: document.getElementById("name-field"),
  handle: document.getElementById("handle"),
  handleField: document.getElementById("handle-field"),
  password: document.getElementById("password"),
  tabs: document.querySelectorAll(".tab"),
  search: document.getElementById("search"),
  userList: document.getElementById("user-list"),
  chatHeader: document.getElementById("chat-header"),
  chatTitle: document.getElementById("chat-title"),
  chatSubtitle: document.getElementById("chat-subtitle"),
  messages: document.getElementById("messages"),
  messageForm: document.getElementById("message-form"),
  messageInput: document.getElementById("message-input"),
  typing: document.getElementById("typing"),
  chatError: document.getElementById("chat-error"),
  openProfile: document.getElementById("open-profile"),
  closeProfile: document.getElementById("close-profile"),
  profilePanel: document.getElementById("profile-panel"),
  profileForm: document.getElementById("profile-form"),
  profileSave: document.getElementById("profile-save"),
  profileView: document.getElementById("profile-view"),
  viewName: document.getElementById("view-name"),
  viewHandle: document.getElementById("view-handle"),
  viewStatus: document.getElementById("view-status"),
  viewBio: document.getElementById("view-bio"),
  viewJoined: document.getElementById("view-joined"),
  profileName: document.getElementById("profile-name"),
  profileBio: document.getElementById("profile-bio"),
  profileJoined: document.getElementById("profile-joined"),
  profileError: document.getElementById("profile-error"),
  profilePage: document.getElementById("profile-page"),
  pageBack: document.getElementById("page-back"),
  pageJoined: document.getElementById("page-joined"),
  pageProfileView: document.getElementById("page-profile-view"),
  pageViewName: document.getElementById("page-view-name"),
  pageViewHandle: document.getElementById("page-view-handle"),
  pageViewBio: document.getElementById("page-view-bio"),
  pageProfileForm: document.getElementById("page-profile-form"),
  pageProfileName: document.getElementById("page-profile-name"),
  pageProfileHandle: document.getElementById("page-profile-handle"),
  pageProfileBio: document.getElementById("page-profile-bio"),
  pageProfileError: document.getElementById("page-profile-error"),
};

async function api(path, { method = "GET", json = null } = {}) {
  const options = { method, headers: {} };
  if (state.token) {
    options.headers.Authorization = `Bearer ${state.token}`;
  }
  if (json !== null) {
    options.headers["Content-Type"] = "application/json";
    options.body = JSON.stringify(json);
  }

  const response = await fetch(path, options);
  let data = null;
  try {
    data = await response.json();
  } catch (error) {
    data = null;
  }
  if (!response.ok) {
    throw new Error((data && data.error) || "Ошибка запроса");
  }
  return data;
}

function showAuthError(text) {
  elements.authError.textContent = text;
  elements.authError.hidden = false;
}

function showChatError(text) {
  elements.chatError.textContent = text;
  elements.chatError.hidden = false;
}

function clearErrors() {
  elements.authError.hidden = true;
  elements.chatError.hidden = true;
}

function formatTime(value) {
  if (!value) {
    return "";
  }
  return new Date(value).toLocaleTimeString("ru-RU", {
    hour: "2-digit",
    minute: "2-digit",
  });
}

function avatarText(user) {
  if (!user || !user.name) {
    return "?";
  }
  return user.name.trim().slice(0, 1).toUpperCase();
}

function selectedUser() {
  return state.users.find((user) => user.id === state.selectedUserId) || null;
}

function setMode(mode) {
  state.mode = mode;
  const registering = mode === "register";
  elements.tabs.forEach((tab) => {
    tab.classList.toggle("active", tab.dataset.tab === mode);
  });
  elements.handleField.hidden = !registering;
  elements.nameField.hidden = !registering;
  elements.name.required = registering;
  elements.name.disabled = !registering;
  elements.handle.required = registering;
  elements.handle.disabled = !registering;
  elements.password.autocomplete = registering ? "new-password" : "current-password";
  elements.authSubmit.textContent = registering ? "Зарегистрироваться" : "Войти";
  elements.authError.hidden = true;
}

function renderUsers() {
  elements.userList.replaceChildren();

  state.users.forEach((user) => {
    const item = document.createElement("li");
    const button = document.createElement("button");
    button.type = "button";
    button.className = "user-button";
    button.classList.toggle("active", user.id === state.selectedUserId);

    const avatar = document.createElement("span");
    avatar.className = "avatar avatar-button";
    avatar.textContent = avatarText(user);
    avatar.addEventListener("click", (event) => {
      event.stopPropagation();
      openUserProfile(user.id);
    });

    const meta = document.createElement("span");
    meta.className = "user-meta";
    const name = document.createElement("span");
    name.textContent = user.name;
    const handle = document.createElement("span");
    handle.className = "status";
    handle.textContent = `@${user.handle} · ${user.status}`;
    meta.append(name, handle);

    button.append(avatar, meta);

    if (user.unread) {
      const badge = document.createElement("span");
      badge.className = "unread";
      badge.textContent = String(user.unread);
      button.append(badge);
    }

    button.addEventListener("click", () => selectUser(user.id));
    item.append(button);
    elements.userList.append(item);
  });

  if (!state.users.length) {
    const item = document.createElement("li");
    item.className = "empty";
    const searching = Boolean(elements.search.value.trim());
    item.textContent = searching
      ? "Ничего не найдено"
      : "Других пользователей пока нет";
    elements.userList.append(item);
  }
}

function showTyping(visible) {
  elements.typing.hidden = !visible;
}

function renderMessages() {
  const peer = selectedUser();
  elements.messages.replaceChildren();
  showTyping(false);

  if (!peer) {
    elements.chatTitle.textContent = "Выберите чат";
    elements.chatSubtitle.textContent = "";
    const empty = document.createElement("p");
    empty.className = "empty";
    empty.textContent = "Выберите пользователя, чтобы начать диалог";
    elements.messages.append(empty);
    return;
  }

  elements.chatTitle.textContent = peer.name;
  elements.chatSubtitle.textContent = `@${peer.handle} · ${peer.status}`;

  if (!state.messages.length) {
    const empty = document.createElement("p");
    empty.className = "empty";
    empty.textContent = "Сообщений пока нет";
    elements.messages.append(empty);
    return;
  }

  state.messages.forEach((message) => {
    const bubble = document.createElement("div");
    bubble.className = "message";
    bubble.classList.toggle("mine", message.mine);
    if (message.id < 0) {
      bubble.classList.add("sending");
    }

    const text = document.createElement("span");
    text.className = "message-text";
    text.textContent = message.text;
    bubble.append(text);

    const meta = document.createElement("span");
    meta.className = "message-time";
    const parts = [formatTime(message.created_at)];
    if (message.edited_at) {
      parts.push("изменено");
    }
    if (message.mine && message.read_at) {
      parts.push("прочитано");
    }
    meta.textContent = parts.join(" · ");
    bubble.append(meta);

    if (message.mine && message.id > 0) {
      const actions = document.createElement("span");
      actions.className = "message-actions";

      const edit = document.createElement("button");
      edit.type = "button";
      edit.className = "message-action";
      edit.textContent = "изменить";
      edit.addEventListener("click", () => editMessage(message));

      const remove = document.createElement("button");
      remove.type = "button";
      remove.className = "message-action";
      remove.textContent = "удалить";
      remove.addEventListener("click", () => deleteMessage(message));

      actions.append(edit, remove);
      bubble.append(actions);
    }

    elements.messages.append(bubble);
  });

  elements.messages.scrollTop = elements.messages.scrollHeight;
}

function render() {
  const loggedIn = Boolean(state.me);
  const showProfile = loggedIn && state.activeTab === "profile";
  const hasChat = loggedIn && Boolean(state.selectedUserId) && !showProfile;
  elements.authScreen.hidden = loggedIn;
  elements.messengerScreen.hidden = !loggedIn || showProfile;
  elements.profilePage.hidden = !showProfile;
  elements.tabsNav.hidden = !loggedIn;
  elements.currentUser.hidden = !loggedIn;
  elements.chatHeader.hidden = !hasChat;
  elements.messageForm.hidden = !hasChat;
  if (!hasChat) {
    elements.chatError.hidden = true;
  }
  elements.userName.textContent = loggedIn ? state.me.name : "";
  elements.userHandle.textContent = loggedIn ? `@${state.me.handle}` : "";
  elements.myAvatar.textContent = loggedIn ? avatarText(state.me) : "";
  elements.messengerScreen.classList.toggle(
    "chats-only",
    loggedIn && state.activeTab === "chats"
  );
  markTab(loggedIn ? state.activeTab : "people");
  renderUsers();
  renderMessages();
}

function formatDate(value) {
  if (!value) {
    return "";
  }
  return new Date(value).toLocaleDateString("ru-RU", {
    day: "numeric",
    month: "long",
    year: "numeric",
  });
}

function renderProfile() {
  if (!state.me) {
    return;
  }
  elements.profileForm.hidden = false;
  elements.profileView.hidden = true;
  elements.profileName.value = state.me.name;
  elements.profileHandle.value = state.me.handle;
  elements.profileBio.value = state.me.bio || "";
  elements.profileJoined.textContent = `На Delato с ${formatDate(state.me.joined)}`;
}

function renderPageProfile() {
  if (!state.me) {
    return;
  }
  elements.pageProfileForm.hidden = false;
  elements.pageProfileView.hidden = true;
  elements.pageProfileName.value = state.me.name;
  elements.pageProfileHandle.value = state.me.handle;
  elements.pageProfileBio.value = state.me.bio || "";
  elements.pageJoined.textContent = `На Delato с ${formatDate(state.me.joined)}`;
}

function renderUserProfile(profile) {
  elements.profileForm.hidden = true;
  elements.profileView.hidden = false;
  elements.viewName.textContent = profile.name;
  elements.viewHandle.textContent = `@${profile.handle}`;
  elements.viewStatus.textContent = profile.status || "";
  elements.viewBio.textContent = profile.bio || "О себе не указано";
  elements.viewJoined.textContent = `На Delato с ${formatDate(profile.joined)}`;
}

function markTab(view) {
  elements.navTabs.forEach((tab) => {
    tab.classList.toggle("active", tab.dataset.view === view);
  });
}

function setTab(view) {
  if (!state.me) {
    return;
  }
  if (view === "profile") {
    openProfilePage();
    return;
  }
  closeProfile();
  state.activeTab = view;
  state.previousTab = view;
  render();
  loadUsers().then(() => {
    if (view !== "chats" || state.selectedUserId || !state.users.length) {
      return;
    }
    const target = state.users.find((user) => user.unread) || state.users[0];
    selectUser(target.id);
  });
}

function openProfilePage() {
  if (!state.me) {
    return;
  }
  state.profileUserId = null;
  if (state.activeTab !== "profile") {
    state.previousTab = state.activeTab;
  }
  state.activeTab = "profile";
  closeProfile();
  renderPageProfile();
  render();
}

function openProfile() {
  if (!state.me) {
    return;
  }
  state.profileUserId = null;
  if (state.activeTab !== "profile") {
    state.previousTab = state.activeTab;
  }
  state.activeTab = "profile";
  renderProfile();
  renderPageProfile();
  render();
  elements.profileError.hidden = true;
  elements.profilePanel.hidden = false;
  elements.profileName.focus();
}

async function openUserProfile(userId) {
  if (!state.me) {
    return;
  }
  try {
    const profile = await api(`/api/profile/${userId}`);
    state.profileUserId = userId;
    if (state.activeTab !== "profile") {
      state.previousTab = state.activeTab;
    }
    state.activeTab = "profile";
    renderPageProfile();
    renderUserProfile(profile);
    render();
    elements.profileError.hidden = true;
    elements.profilePanel.hidden = false;
  } catch (error) {
    showChatError(error.message);
  }
}

function closeProfile() {
  elements.profilePanel.hidden = true;
  elements.profileError.hidden = true;
}

function returnFromProfile() {
  closeProfile();
  setTab(state.previousTab === "profile" ? "people" : state.previousTab);
}

async function submitProfile(event, fields, errorElement) {
  event.preventDefault();
  if (state.profileUserId !== null) {
    return;
  }
  errorElement.hidden = true;
  try {
    const data = await api("/api/profile", {
      method: "PATCH",
      json: {
        name: fields.name.trim(),
        handle: fields.handle.trim(),
        bio: fields.bio.trim(),
      },
    });
    state.me = data.user;
    await loadUsers();
    render();
    renderProfile();
    renderPageProfile();
  } catch (error) {
    errorElement.textContent = error.message;
    errorElement.hidden = false;
  }
}

function saveProfile(event) {
  return submitProfile(
    event,
    {
      name: elements.profileName.value,
      handle: elements.profileHandle.value,
      bio: elements.profileBio.value,
    },
    elements.profileError
  );
}

function savePageProfile(event) {
  return submitProfile(
    event,
    {
      name: elements.pageProfileName.value,
      handle: elements.pageProfileHandle.value,
      bio: elements.pageProfileBio.value,
    },
    elements.pageProfileError
  );
}

async function loadUsers() {
  if (!state.me) {
    return;
  }
  try {
    const query = elements.search.value.trim();
    state.users = await api(`/api/users?q=${encodeURIComponent(query)}`);
    renderUsers();
  } catch (error) {
    showChatError(error.message);
  }
}

async function loadMessages() {
  const peerId = state.selectedUserId;
  if (!peerId) {
    return;
  }
  try {
    const messages = await api(`/api/messages?peer_id=${peerId}`);
    if (state.selectedUserId !== peerId) {
      return;
    }
    state.messages = messages;
    renderMessages();
    await api("/api/messages/read", {
      method: "POST",
      json: { peer_id: peerId },
    });
    await loadUsers();
  } catch (error) {
    showChatError(error.message);
  }
}

async function selectUser(userId) {
  if (state.selectedUserId === userId) {
    return;
  }
  state.selectedUserId = userId;
  state.messages = [];
  clearErrors();
  render();
  await loadMessages();
  elements.messageInput.focus();
}

function connectSocket() {
  if (socket || typeof io === "undefined") {
    return;
  }
  socket = io();

  socket.on("connect", () => {
    socket.emit("join", { token: state.token });
  });

  socket.on("unauthorized", () => {
    handleLogout();
  });

  socket.on("message", async (message) => {
    if (!state.me) {
      return;
    }
    if (
      message.sender_id === state.selectedUserId ||
      message.recipient_id === state.selectedUserId
    ) {
      if (!state.messages.some((item) => item.id === message.id)) {
        state.messages.push(message);
        state.messages.sort((left, right) => left.created_at - right.created_at);
        renderMessages();
      }
      await api("/api/messages/read", {
        method: "POST",
        json: { peer_id: state.selectedUserId },
      }).catch(() => {});
    }
    await loadUsers();
  });

  socket.on("message_read", (data) => {
    if (data.peer_id !== state.selectedUserId) {
      return;
    }
    state.messages.forEach((message) => {
      if (message.mine && !message.read_at) {
        message.read_at = data.read_at;
      }
    });
    renderMessages();
  });

  socket.on("message_edited", (message) => applyMessageChange(message));
  socket.on("message_deleted", (message) => removeMessage(message));

  socket.on("typing", (data) => {
    if (data.user_id === state.selectedUserId) {
      showTyping(data.typing);
    }
  });

  socket.on("presence", () => loadUsers());
}

function applyMessageChange(message) {
  const index = state.messages.findIndex((item) => item.id === message.id);
  if (index >= 0) {
    state.messages[index] = message;
    renderMessages();
  }
  loadUsers();
}

function removeMessage(message) {
  const index = state.messages.findIndex((item) => item.id === message.id);
  if (index >= 0) {
    state.messages.splice(index, 1);
    renderMessages();
  }
  loadUsers();
}

async function editMessage(message) {
  const text = window.prompt("Изменить сообщение", message.text);
  if (text === null || !text.trim()) {
    return;
  }
  try {
    const updated = await api(`/api/messages/${message.id}/edit`, {
      method: "POST",
      json: { text: text.trim() },
    });
    const index = state.messages.findIndex((item) => item.id === updated.id);
    if (index >= 0) {
      state.messages[index] = updated;
      renderMessages();
    }
  } catch (error) {
    showChatError(error.message);
  }
}

async function deleteMessage(message) {
  if (!window.confirm("Удалить сообщение?")) {
    return;
  }
  try {
    const removed = await api(`/api/messages/${message.id}`, { method: "DELETE" });
    removeMessage(removed);
  } catch (error) {
    showChatError(error.message);
  }
}

async function handleAuth(event) {
  event.preventDefault();
  clearErrors();

  const payload = {
    email: elements.email.value.trim(),
    password: elements.password.value,
  };
  if (state.mode === "register") {
    payload.name = elements.name.value.trim();
    payload.handle = elements.handle.value.trim();
    payload.bio = "";
  }

  try {
    const data = await api(`/api/${state.mode}`, {
      method: "POST",
      json: payload,
    });
    state.token = data.token;
    localStorage.setItem("delato-token", data.token);
    state.me = data.user;
    elements.authForm.reset();
    connectSocket();
    await loadUsers();
    render();
  } catch (error) {
    showAuthError(error.message);
  }
}

async function handleLogout() {
  try {
    await api("/api/logout", { method: "POST" });
  } catch (error) {
    return;
  }
  if (socket) {
    socket.disconnect();
    socket = null;
  }
  state.token = "";
  localStorage.removeItem("delato-token");
  state.me = null;
  state.users = [];
  state.messages = [];
  state.selectedUserId = null;
  state.activeTab = "people";
  state.previousTab = "people";
  closeProfile();
  clearErrors();
  render();
}

async function handleSend(event) {
  event.preventDefault();
  if (!state.selectedUserId) {
    showChatError("Сначала выберите пользователя");
    elements.search.focus();
    return;
  }
  const text = elements.messageInput.value.trim();
  if (!text) {
    showChatError("Введите сообщение");
    elements.messageInput.focus();
    return;
  }

  const peerId = state.selectedUserId;
  clearErrors();
  try {
    const message = await api("/api/messages", {
      method: "POST",
      json: { peer_id: peerId, text },
    });
    if (state.selectedUserId === peerId) {
      if (!state.messages.some((item) => item.id === message.id)) {
        state.messages.push(message);
      }
      renderMessages();
    }
    elements.messageInput.value = "";
    showTyping(false);
    if (socket) {
      socket.emit("typing", { peer_id: peerId, typing: false });
    }
    await loadUsers();
  } catch (error) {
    showChatError(error.message);
  }
}

elements.tabs.forEach((tab) => {
  tab.addEventListener("click", () => setMode(tab.dataset.tab));
});
elements.navTabs.forEach((tab) => {
  tab.addEventListener("click", () => setTab(tab.dataset.view));
});
elements.authForm.addEventListener("submit", handleAuth);
elements.logout.addEventListener("click", handleLogout);
elements.myAvatar.addEventListener("click", openProfile);
elements.openProfile.addEventListener("click", openProfilePage);
elements.pageBack.addEventListener("click", () =>
  setTab(state.previousTab === "profile" ? "people" : state.previousTab)
);
elements.closeProfile.addEventListener("click", returnFromProfile);
elements.profileForm.addEventListener("submit", saveProfile);
elements.pageProfileForm.addEventListener("submit", savePageProfile);
document.addEventListener("keydown", (event) => {
  if (event.key === "Escape" && !elements.profilePanel.hidden) {
    returnFromProfile();
  }
});
elements.messageForm.addEventListener("submit", handleSend);
elements.search.addEventListener("input", () => {
  clearTimeout(state.searchTimer);
  state.searchTimer = setTimeout(loadUsers, 200);
});
elements.messageInput.addEventListener("input", () => {
  if (!socket || !state.selectedUserId) {
    return;
  }
  socket.emit("typing", { peer_id: state.selectedUserId, typing: true });
  clearTimeout(state.typingTimer);
  state.typingTimer = setTimeout(() => {
    if (state.selectedUserId && socket) {
      socket.emit("typing", { peer_id: state.selectedUserId, typing: false });
    }
  }, 1500);
});

setMode("login");

async function boot() {
  render();
  if (!state.token) {
    return;
  }
  try {
    const data = await api("/api/me");
    if (!data.user) {
      throw new Error("Сессия не найдена");
    }
    state.me = data.user;
    connectSocket();
    await loadUsers();
    render();
  } catch (error) {
    state.token = "";
    localStorage.removeItem("delato-token");
    state.me = null;
    render();
  }
}

boot();
