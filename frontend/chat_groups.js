let activeChannel = null;
let activeChannelUnsubscribe = null;
let activeRosterUnsubscribe = null;
let directorySearchRequest = 0;
let showingArchived = false;
let messageRenderSequence = 0;

function showSection(sectionId) {
    ["chat-section", "missions-section", "leaderboard-section"].forEach(id => {
        document.getElementById(id).style.display = id === sectionId ? "flex" : "none";
    });
    if (sectionId === "missions-section") loadMission();
    if (sectionId === "leaderboard-section") loadLeaderboard();
}

function joinActiveChannel(channel) {
    if (activeChannelUnsubscribe) activeChannelUnsubscribe();
    if (activeRosterUnsubscribe) activeRosterUnsubscribe();
    activeChannel = channel;
    document.getElementById("active-channel-title").textContent = channel.title;
    document.getElementById("archive-channel-button").style.display = "inline-block";
    document.getElementById("group-admin-tools").style.display = "none";
    document.getElementById("roster-sidebar").style.display = channel.type === "group" ? "block" : "none";

    const image = document.getElementById("active-chat-img");
    if (channel.type === "group" && channel.avatar) {
        image.src = channel.avatar;
        image.style.display = "block";
    } else {
        image.style.display = "none";
    }

    document.getElementById("chat-messages").replaceChildren();
    showSection("chat-section");
    activeChannelUnsubscribe = subscribeFirebaseMessages(channel, messages => {
        if (!activeChannel || activeChannel.type !== channel.type || activeChannel.id !== channel.id) return;
        renderStoredMessages(messages);
    }, error => {
        if (!activeChannel || activeChannel.type !== channel.type || activeChannel.id !== channel.id) return;
        closeActiveChannel();
        document.getElementById("chat-status").textContent = `تعذر فتح المحادثة: ${error.message}`;
    });
    if (channel.type === "group" && activeChannel &&
        activeChannel.type === channel.type && activeChannel.id === channel.id) {
        activeRosterUnsubscribe = subscribeFirebaseGroupMembers(
            channel.id,
            members => renderGroupRoster(channel, members),
            error => {
                if (!activeChannel || activeChannel.type !== channel.type || activeChannel.id !== channel.id) return;
                closeActiveChannel();
                document.getElementById("chat-status").textContent = `تعذر تحميل الأعضاء: ${error.message}`;
            }
        );
    }
}

async function openDM() {
    const target = document.getElementById("dm-target").value.trim();
    if (!target || !currentUser) return;
    try {
        const profile = await findUserByCodename(target);
        const channel = await openDirectWith(profile.uid);
        joinActiveChannel(channel);
        refreshConversationList();
    } catch (error) {
        alert(error.message);
    }
}

async function searchDirectory() {
    const query = document.getElementById("directory-search-query").value.trim();
    const type = document.getElementById("directory-search-type").value;
    const resultsList = document.getElementById("directory-search-results");
    const status = document.getElementById("directory-search-status");
    const searchSequence = ++directorySearchRequest;
    resultsList.replaceChildren();
    if (query.length < 2) {
        status.textContent = "اكتب حرفين على الأقل للبحث.";
        return;
    }

    status.textContent = "جارٍ البحث...";
    try {
        const results = await searchFirebaseDirectory(query, type);
        if (searchSequence !== directorySearchRequest) return;
        if (results.length === 0) {
            status.textContent = "لا توجد نتائج.";
            return;
        }
        status.textContent = `النتائج: ${results.length}`;
        results.forEach(result => {
            const item = document.createElement("li");
            const description = document.createElement("span");
            const action = document.createElement("button");
            action.type = "button";
            action.className = "small-btn";
            if (type === "people") {
                description.textContent = `${result.country || "🌐"} ${result.codename} · LVL ${result.level || 1}`;
                const labels = {
                    none: "إضافة صديق",
                    outgoing: "بانتظار القبول",
                    incoming: "قبول الطلب",
                    friend: "محادثة"
                };
                action.textContent = labels[result.relationship];
                action.disabled = result.relationship === "outgoing";
                action.addEventListener("click", async () => {
                    try {
                        if (result.relationship === "none") {
                            await sendFriendRequest(result.uid);
                            status.textContent = `أُرسل طلب الصداقة إلى ${result.codename}.`;
                            searchDirectory();
                        } else if (result.relationship === "incoming") {
                            await acceptFriendRequest(result.uid);
                            const channel = await openDirectWith(result.uid);
                            joinActiveChannel(channel);
                        } else if (result.relationship === "friend") {
                            const channel = await openDirectWith(result.uid);
                            joinActiveChannel(channel);
                        }
                    } catch (error) {
                        alert(error.message);
                    }
                });
            } else {
                description.textContent = `${result.name} · المالك: ${result.owner || "—"}`;
                action.textContent = result.is_member ? "فتح" : "انضمام";
                action.addEventListener("click", () => {
                    document.getElementById("grp-name").value = result.name;
                    joinGroup();
                });
            }
            item.append(description, action);
            resultsList.appendChild(item);
        });
    } catch (error) {
        if (searchSequence === directorySearchRequest) status.textContent = error.message;
    }
}

function renderFriendRequests(requests) {
    const list = document.getElementById("friend-requests-list");
    list.replaceChildren();
    requests.forEach(request => {
        const item = document.createElement("li");
        const label = document.createElement("span");
        label.textContent = `${request.profile.country || "🌐"} ${request.profile.codename}`;
        const accept = document.createElement("button");
        accept.type = "button";
        accept.className = "small-btn";
        accept.textContent = "قبول";
        accept.addEventListener("click", async () => {
            try {
                await acceptFriendRequest(request.id);
            } catch (error) {
                alert(error.message);
            }
        });
        item.append(label, accept);
        list.appendChild(item);
    });
    if (!requests.length) {
        const empty = document.createElement("li");
        empty.textContent = "لا توجد طلبات جديدة.";
        list.appendChild(empty);
    }
}

async function renderConversationList(channels) {
    const activeList = document.getElementById("conversation-list");
    const archivedList = document.getElementById("archived-list");
    activeList.replaceChildren();
    archivedList.replaceChildren();
    channels.active.forEach(channel => {
        const item = document.createElement("li");
        const open = document.createElement("button");
        open.type = "button";
        open.className = "channel-open-btn";
        open.textContent = channel.type === "group" ? `👥 ${channel.title}` : `💬 ${channel.title}`;
        open.addEventListener("click", () => joinActiveChannel(channel));
        const leave = document.createElement("button");
        leave.type = "button";
        leave.className = "archive-btn";
        leave.textContent = "⤴";
        leave.title = "حفظ وخروج";
        leave.setAttribute("aria-label", `حفظ والخروج من ${channel.title}`);
        leave.addEventListener("click", async () => {
            try {
                await archiveFirebaseChannel(channel);
                if (activeChannel && activeChannel.id === channel.id && activeChannel.type === channel.type) {
                    closeActiveChannel();
                }
                refreshConversationList();
            } catch (error) {
                alert(error.message);
            }
        });
        item.append(open, leave);
        activeList.appendChild(item);
    });
    channels.archived.forEach(archive => {
        const item = document.createElement("li");
        const label = document.createElement("span");
        label.textContent = `${archive.type === "group" ? "📦" : "🗂️"} ${archive.title}`;
        const restore = document.createElement("button");
        restore.type = "button";
        restore.className = "small-btn";
        restore.textContent = "استعادة";
        restore.addEventListener("click", async () => {
            try {
                await restoreFirebaseChannel(archive);
                refreshConversationList();
            } catch (error) {
                alert(error.message);
            }
        });
        item.append(label, restore);
        archivedList.appendChild(item);
    });
    document.getElementById("archived-list").style.display = showingArchived ? "flex" : "none";
    document.getElementById("toggle-archive-button").textContent =
        showingArchived ? "إخفاء المحفوظة" : `المحفوظة (${channels.archived.length})`;
    if (!channels.active.length) {
        const empty = document.createElement("li");
        empty.textContent = "لا توجد محادثات نشطة بعد.";
        activeList.appendChild(empty);
    }
}

function toggleArchivedConversations() {
    showingArchived = !showingArchived;
    refreshConversationList();
}

function closeActiveChannel() {
    if (activeChannelUnsubscribe) activeChannelUnsubscribe();
    if (activeRosterUnsubscribe) activeRosterUnsubscribe();
    messageRenderSequence += 1;
    activeChannelUnsubscribe = null;
    activeRosterUnsubscribe = null;
    activeChannel = null;
    document.getElementById("active-channel-title").textContent = "اختر محادثة أو مجموعة للبدء";
    document.getElementById("archive-channel-button").style.display = "none";
    renderChatPlaceholder(
        "أهلاً بك في DARK_CITADEL",
        "اختر محادثة من القائمة، أو ابحث عن أصدقاء وأنشئ مجموعة جديدة."
    );
    document.getElementById("roster-sidebar").style.display = "none";
    document.getElementById("group-admin-tools").style.display = "none";
}

async function createGroup() {
    const name = document.getElementById("grp-name").value.trim();
    if (!name) return;
    try {
        const group = await createFirebaseGroup(name, groupAvatarBase64);
        const channel = {
            type: "group",
            id: group.id,
            title: group.name,
            avatar: group.avatar,
            role: "owner"
        };
        joinActiveChannel(channel);
        refreshConversationList();
    } catch (error) {
        alert(error.message);
    }
}

async function joinGroup() {
    const name = document.getElementById("grp-name").value.trim();
    if (!name) return;
    try {
        const group = await joinFirebaseGroup(name);
        joinActiveChannel({
            type: "group",
            id: group.id,
            title: group.name,
            avatar: group.avatar,
            role: currentUser.uid === group.ownerUid ? "owner" : "member"
        });
        refreshConversationList();
    } catch (error) {
        alert(error.message);
    }
}

async function manageGroup(action) {
    if (!activeChannel || activeChannel.type !== "group") {
        alert("افتح مجموعة أولاً.");
        return;
    }
    const target = document.getElementById("admin-target-user").value.trim();
    if (!target) {
        alert("أدخل اسم العضو أولاً.");
        return;
    }
    try {
        await changeFirebaseGroupMember(action, activeChannel.id, target);
        document.getElementById("admin-target-user").value = "";
    } catch (error) {
        alert(error.message);
    }
}

async function archiveActiveChannel() {
    if (!activeChannel) return;
    try {
        await archiveFirebaseChannel(activeChannel);
        closeActiveChannel();
        refreshConversationList();
    } catch (error) {
        alert(error.message);
    }
}

async function sendMessage() {
    if (!activeChannel) {
        alert("اختر محادثة أو مجموعة أولاً.");
        return;
    }
    const input = document.getElementById("chat-input");
    if (!input.value.trim()) return;
    try {
        const ciphertext = await encryptMsg(input.value, document.getElementById("e2ee-pass").value);
        await sendFirebaseMessage(activeChannel, ciphertext);
        input.value = "";
    } catch (error) {
        alert(error.message);
    }
}

async function renderStoredMessages(messages) {
    const box = document.getElementById("chat-messages");
    const renderSequence = ++messageRenderSequence;
    if (!messages.length) {
        renderChatPlaceholder("بداية محادثتكما", "أرسل أول رسالة لبدء المحادثة.");
        return;
    }
    const renderedMessages = [];
    for (const message of messages) {
        renderedMessages.push(await renderChatMessage(message));
    }
    if (renderSequence !== messageRenderSequence) return;
    box.replaceChildren(...renderedMessages);
    box.scrollTop = box.scrollHeight;
}

async function renderChatMessage(data) {
    let text;
    try {
        text = await decryptMsg(data.ciphertext, document.getElementById("e2ee-pass").value);
    } catch (error) {
        text = "[تعذر فك الرسالة؛ تحقق من مفتاح التشفير.]";
    }

    const bubble = document.createElement("div");
    bubble.className = "msg-bubble";
    const meta = document.createElement("div");
    meta.className = "msg-meta";
    meta.textContent = `${data.country || "🌐"} ${data.sender || "مستخدم"} [LVL ${data.level || 1}]`;
    const content = document.createElement("div");
    content.textContent = text;
    bubble.append(meta, content);
    return bubble;
}

function renderChatPlaceholder(title, description) {
    const box = document.getElementById("chat-messages");
    const state = document.createElement("div");
    state.className = "empty-chat-state";
    const icon = document.createElement("div");
    icon.className = "empty-chat-icon";
    icon.setAttribute("aria-hidden", "true");
    icon.textContent = "✦";
    const heading = document.createElement("h4");
    heading.textContent = title;
    const text = document.createElement("p");
    text.textContent = description;
    state.append(icon, heading, text);
    box.replaceChildren(state);
}

function renderGroupRoster(channel, members) {
    const list = document.getElementById("online-members-list");
    list.replaceChildren();
    let ownRole = "";
    members.forEach(member => {
        if (member.uid === currentUser.uid) ownRole = member.role;
        const item = document.createElement("li");
        const name = document.createElement("span");
        name.textContent = member.codename;
        item.appendChild(name);
        if (member.role === "owner" || member.role === "mod") {
            const badge = document.createElement("span");
            badge.className = member.role === "owner" ? "badge-owner" : "badge-mod";
            badge.textContent = member.role === "owner" ? "👑 المالك" : "🛡️ مشرف";
            item.appendChild(badge);
        }
        list.appendChild(item);
    });
    channel.role = ownRole;
    document.getElementById("group-admin-tools").style.display =
        ownRole === "owner" ? "flex" : "none";
    document.getElementById("promote-group-button").style.display =
        ownRole === "owner" ? "inline-block" : "none";
    document.getElementById("kick-group-button").style.display =
        ownRole === "owner" ? "inline-block" : "none";
    refreshConversationList();
}
