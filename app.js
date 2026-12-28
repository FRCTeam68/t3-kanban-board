let API_URL = localStorage.getItem("ttt_sheets_api_url") || "https://script.google.com/macros/s/AKfycbxrEnKr-9d5d_DNvjLGqTbWkVMWuJTNgAr2-QSmcSQcPmQwYOI_n6lEnmY5cebSvR90jQ/exec";
let pollInterval = Number(localStorage.getItem("ttt_poll_interval") ?? 0);
let showBacklog = localStorage.getItem("ttt_show_backlog") === "true";

let data = {
  students: [],
  mentors: [],
  tasks: [],
  gantt: [],
  competitions: []
};

let activeTaskId = null;
let pendingAssignees = [];
let pendingMentors = [];
let pendingNewAssignees = [];
let pendingNewMentors = [];
let pendingBlockTaskId = null;
let suppressCardClick = false;
let pollTimer = null;
let ganttAvailable = false;
let ganttZoom = 0;
let ganttFocus = 0;
let ganttCustomStart = "";
let ganttCustomEnd = "";
const ganttCollapsed = new Set();

// Touch Drag System
let activeDragCard = null;
let touchClone = null;
let dragStartX = 0;
let dragStartY = 0;
let dragOffsetX = 0;
let dragOffsetY = 0;
let isDraggingActive = false;

function setSyncStatus(state, msg) {
  const dot = document.getElementById("syncDot");
  const txt = document.getElementById("saveStatus");
  dot.className = "dot " + (state === "syncing" ? "syncing" : state === "error" ? "error" : "");
  txt.textContent = msg;
}

// Instant trigger for low-latency touch response
function bindInstantTap(elId, fn) {
  const el = document.getElementById(elId);
  if (!el) return;

  el.addEventListener("pointerdown", (e) => {
    if (e.pointerType === "mouse" && e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    fn();
  }, { passive: false });
}

// Fullscreen Toggle
function toggleFullscreen() {
  const isFull = !!(document.fullscreenElement || document.webkitFullscreenElement || document.mozFullScreenElement || document.msFullscreenElement);
  
  if (!isFull) {
    const root = document.documentElement;
    if (root.requestFullscreen) {
      root.requestFullscreen().catch(() => {});
    } else if (root.webkitRequestFullscreen) {
      root.webkitRequestFullscreen();
    }
  } else {
    if (document.exitFullscreen) {
      document.exitFullscreen().catch(() => {});
    } else if (document.webkitExitFullscreen) {
      document.webkitExitFullscreen();
    }
  }
}

function updateFullscreenBtn() {
  const btn = document.getElementById("fullscreenBtn");
  if (!btn) return;
  const isFull = !!(document.fullscreenElement || document.webkitFullscreenElement || document.mozFullScreenElement || document.msFullscreenElement);
  btn.innerHTML = isFull 
    ? `✕ <span class="hide-small">Exit</span>` 
    : `⛶ <span class="hide-small">Fullscreen</span>`;
}

document.addEventListener("fullscreenchange", updateFullscreenBtn);
document.addEventListener("webkitfullscreenchange", updateFullscreenBtn);

function toggleBacklog() {
  showBacklog = !showBacklog;
  localStorage.setItem("ttt_show_backlog", String(showBacklog));
  updateBacklogBtn();
  render();
}

function updateBacklogBtn() {
  const btn = document.getElementById("toggleBacklogBtn");
  if (btn) {
    const textSpan = btn.querySelector(".btn-text");
    if (textSpan) {
      textSpan.textContent = showBacklog ? "📂 Backlog" : "📁 Backlog";
    } else {
      btn.textContent = showBacklog ? "📂 Backlog" : "📁 Backlog";
    }
  }
}

function hideLoader() {
  const loader = document.getElementById("boardLoader");
  if (loader) loader.classList.add("hidden");
}

function sortTasks(taskList) {
  const prioWeight = { high: 0, medium: 1, low: 2 };
  return [...taskList].sort((a, b) => {
    if (a.due && b.due) {
      const cmp = a.due.localeCompare(b.due);
      if (cmp !== 0) return cmp;
    } else if (a.due && !b.due) {
      return -1;
    } else if (!a.due && b.due) {
      return 1;
    }
    const pA = prioWeight[a.priority] ?? 1;
    const pB = prioWeight[b.priority] ?? 1;
    return pA - pB;
  });
}

// Fetch tasks and people with robust column key normalization
async function fetchTasksFromSheets(isManual = false) {
  if (!API_URL || API_URL.includes("YOUR_APPS_SCRIPT")) {
    setSyncStatus("error", "Add Google Apps Script URL in Settings (⚙)");
    hideLoader();
    return;
  }
  const btn = document.getElementById("refreshBtn");
  if (isManual && btn) btn.classList.add("spinning");
  setSyncStatus("syncing", "Fetching latest tasks...");

  try {
    const res = await fetch(API_URL);
    const json = await res.json();
    if (json.tasks) {
      data.tasks = json.tasks.map(t => ({
        id: Number(t.id),
        title: t.title || "",
        desc: t.desc || t.description || "",
        category: t.category || "Other",
        priority: (t.priority || "medium").toLowerCase(),
        due: t.due || t.dueDate || t["due date"] || "",
        status: (t.status || "todo").toLowerCase(),
        assignee: t.assignee || t.assignees || "",
        mentor: t.mentor || t.mentors || "",
        blockedBy: t.blockedBy || t["blocked by"] || t["blocked_by"] || t.blockedby || "",
        blockedById: t.blockedById ?? t["blocked by id"] ?? t.blockedByID ?? ""
      }));
    }
    if (json.students) data.students = json.students;
    if (json.mentors) data.mentors = json.mentors;
    ganttAvailable = Array.isArray(json.gantt);
    data.gantt = ganttAvailable ? json.gantt.map(normalizeGanttRow) : [];
    data.competitions = Array.isArray(json.competitions) ? json.competitions.map(normalizeCompetition) : [];
    render();
    if (!document.getElementById("ganttView").hidden) renderGantt();
    setSyncStatus("ok", "Live with Sheets • " + new Date().toLocaleTimeString([], {hour:"numeric",minute:"2-digit"}));
  } catch (err) {
    console.error("Fetch failed:", err);
    setSyncStatus("error", "Sync failed • Check connection");
  } finally {
    if (btn) btn.classList.remove("spinning");
    hideLoader();
  }
}

function manualRefresh() {
  fetchTasksFromSheets(true);
}

function resetPollTimer() {
  if (pollTimer) clearInterval(pollTimer);
  if (pollInterval > 0) {
    pollTimer = setInterval(() => fetchTasksFromSheets(false), pollInterval);
  }
}

async function syncToSheets(action, taskOrId) {
  if (!API_URL || API_URL.includes("YOUR_APPS_SCRIPT")) return;
  setSyncStatus("syncing", "Saving change...");
  const payload = action === "delete" ? { action: "delete", id: taskOrId } : { action: action, task: taskOrId };
  try {
    await fetch(API_URL, {
      method: "POST",
      body: JSON.stringify(payload)
    });
    setSyncStatus("ok", "Saved to Sheets • " + new Date().toLocaleTimeString([], {hour:"numeric",minute:"2-digit"}));
  } catch(err) {
    console.error("Sheets update failed:", err);
    setSyncStatus("error", "Error pushing update to Sheet");
  }
}

function render() {
  const board = document.getElementById("board");
  board.innerHTML = "";

  const allCols = [
    ["backlog", "BACKLOG"],
    ["todo", "TO DO"],
    ["progress", "IN PROGRESS"],
    ["blocked", "BLOCKED"],
    ["done", "DONE"]
  ];

  const visibleCols = showBacklog ? allCols : allCols.filter(([status]) => status !== "backlog");
  board.style.gridTemplateColumns = `repeat(${visibleCols.length}, minmax(260px, 1fr))`;

  visibleCols.forEach(([status, label]) => {
    const col = document.createElement("section");
    col.className = "column";
    col.dataset.status = status;

    const rawTasks = data.tasks.filter(t => t.status === status);
    const tasks = sortTasks(rawTasks);

    col.innerHTML = `
      <div class="column-head">
        <div class="column-title">${label}</div>
        <div class="count">${tasks.length}</div>
      </div>
      <div class="dropzone" data-status="${status}">
      </div>`;
    board.appendChild(col);

    const zone = col.querySelector(".dropzone");
    zone.addEventListener("dragover", e => { e.preventDefault(); zone.classList.add("dragover"); });
    zone.addEventListener("dragleave", () => zone.classList.remove("dragover"));
    zone.addEventListener("drop", e => {
      e.preventDefault(); zone.classList.remove("dragover");
      const id = Number(e.dataTransfer.getData("text/plain"));
      moveTask(id, status);
    });

    if (!tasks.length) {
      zone.innerHTML = '<div class="empty">Drop tasks here</div>';
      return;
    }

    const categoryGroups = {};
    tasks.forEach(task => {
      const category = String(task.category || "Other").trim() || "Other";
      if (!categoryGroups[category]) categoryGroups[category] = [];
      categoryGroups[category].push(task);
    });

    Object.entries(categoryGroups).forEach(([category, groupedTasks]) => {
      const categoryKey = `${status}-${category.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "other"}`;
      const collapsedCategories = JSON.parse(localStorage.getItem("ttt_collapsed_categories") || "{}");
      const group = document.createElement("details");
      group.className = "category-group";
      group.dataset.category = category;
      group.open = collapsedCategories[categoryKey] !== true;

      const summary = document.createElement("summary");
      summary.innerHTML = `
        <span class="category-toggle">▾</span>
        <span class="category-name">${escapeHtml(category)}</span>
        <span class="category-count">${groupedTasks.length}</span>`;
      group.appendChild(summary);

      const cardList = document.createElement("div");
      cardList.className = "category-cards";
      groupedTasks.forEach(task => cardList.appendChild(makeCard(task)));
      group.appendChild(cardList);
      zone.appendChild(group);

      group.addEventListener("toggle", () => {
        const collapsed = JSON.parse(localStorage.getItem("ttt_collapsed_categories") || "{}");
        collapsed[categoryKey] = !group.open;
        localStorage.setItem("ttt_collapsed_categories", JSON.stringify(collapsed));
      });
    });
  });
}

function makeCard(task) {
  const el = document.createElement("article");
  el.className = "card";
  el.dataset.id = task.id;
  el.dataset.priority = task.priority;
  el.dataset.status = task.status;
  
  const due = task.due ? `<span class="pill">Due ${formatDate(task.due)}</span>` : "";
  const person = task.assignee 
    ? `<div class="assignee-line">👤 ${escapeHtml(task.assignee)}</div>` 
    : `<div class="assignee-line" style="color:#8b929e">👤 Unassigned</div>`;
  
  const mentorLabel = (task.mentor && task.mentor.includes(",")) ? "🎓 Mentors: " : "🎓 Mentor: ";
  const mentor = task.mentor ? `<div class="mentor-line">${mentorLabel}${escapeHtml(task.mentor)}</div>` : "";
  
  let blockedTag = "";
  if (task.status === "blocked") {
    const blockerName = resolveBlockerName(task);
    blockedTag = blockerName
      ? `<div class="blocked-by-tag">⛔ Waiting on: ${escapeHtml(blockerName)}</div>`
      : `<div class="blocked-by-tag">⛔ Blocked (External / Prerequisite)</div>`;
  }

  el.innerHTML = `
    <div class="drag-strip" title="Hold & drag to move">
      <div class="drag-strip-dots">
        <span class="drag-dot"></span>
        <span class="drag-dot"></span>
        <span class="drag-dot"></span>
      </div>
    </div>
    <div class="card-content">
      <div class="card-top">
        <div class="card-title">${escapeHtml(task.title)}</div>
        <button class="edit-btn" title="Edit details">✏️</button>
      </div>
      ${task.desc ? `<div class="card-desc">${escapeHtml(task.desc)}</div>` : ""}
      <div class="meta">
        <span class="pill">${escapeHtml(task.category)}</span>
        <span class="pill priority ${task.priority}">${task.priority.toUpperCase()}</span>
        ${due}
      </div>
      ${blockedTag}
      <div class="people-tags">
        ${person}
        ${mentor}
      </div>
    </div>`;

  const editBtn = el.querySelector(".edit-btn");
  editBtn.addEventListener("pointerdown", e => {
    e.stopPropagation();
    openEditModal(task.id);
  });

  el.querySelector(".card-content").addEventListener("click", e => {
    if (suppressCardClick || e.target.closest(".edit-btn")) return;
    openAssignment(task.id);
  });

  el.draggable = true;
  el.addEventListener("dragstart", e => {
    e.dataTransfer.setData("text/plain", String(task.id));
  });

  const strip = el.querySelector(".drag-strip");

  strip.addEventListener("pointerdown", e => {
    if (e.button !== 0 && e.pointerType === "mouse") return;
    e.stopPropagation();
    activeDragCard = el;
    dragStartX = e.clientX;
    dragStartY = e.clientY;
    isDraggingActive = false;

    const rect = el.getBoundingClientRect();
    dragOffsetX = e.clientX - rect.left;
    dragOffsetY = e.clientY - rect.top;

    try { strip.setPointerCapture(e.pointerId); } catch (_) {}
  });

  strip.addEventListener("pointermove", e => {
    if (!activeDragCard || activeDragCard !== el) return;
    e.stopPropagation();

    const dist = Math.hypot(e.clientX - dragStartX, e.clientY - dragStartY);
    if (!isDraggingActive && dist > 6) {
      isDraggingActive = true;
      suppressCardClick = true;
      el.classList.add("dragging-origin");

      if (!touchClone) {
        touchClone = el.cloneNode(true);
        touchClone.className = el.className + " touch-drag-clone";
        touchClone.style.width = el.offsetWidth + "px";
        touchClone.style.left = (e.clientX - dragOffsetX) + "px";
        touchClone.style.top = (e.clientY - dragOffsetY) + "px";
        document.body.appendChild(touchClone);
      }
    }

    if (isDraggingActive && touchClone) {
      touchClone.style.left = (e.clientX - dragOffsetX) + "px";
      touchClone.style.top = (e.clientY - dragOffsetY) + "px";
      highlightDrop(e.clientX, e.clientY);
    }
  });

  const endDrag = e => {
    if (!activeDragCard || activeDragCard !== el) return;
    e.stopPropagation();

    if (isDraggingActive) {
      const dropTarget = document.elementFromPoint(e.clientX, e.clientY)?.closest(".dropzone");
      if (dropTarget) {
        moveTask(task.id, dropTarget.dataset.status);
      }
      setTimeout(() => { suppressCardClick = false; }, 80);
    }

    if (touchClone) {
      touchClone.remove();
      touchClone = null;
    }
    el.classList.remove("dragging-origin");
    document.querySelectorAll(".dropzone").forEach(z => z.classList.remove("dragover"));
    activeDragCard = null;
    isDraggingActive = false;
  };

  strip.addEventListener("pointerup", endDrag);
  strip.addEventListener("pointercancel", endDrag);

  return el;
}

function highlightDrop(x, y) {
  document.querySelectorAll(".dropzone").forEach(z => z.classList.remove("dragover"));
  const z = document.elementFromPoint(x, y)?.closest(".dropzone");
  if (z) z.classList.add("dragover");
}

function moveTask(id, status) {
  const task = data.tasks.find(t => String(t.id) === String(id));
  if (!task || task.status === status) { render(); return; }
  
  if (status === "blocked") {
    openBlockerPrompt(id);
    return;
  }

  if (task.status === "blocked" && status !== "blocked") {
    task.blockedBy = "";
  }

  task.status = status;
  render();
  syncToSheets("update", task);
  if (status === "progress" && !task.assignee) openAssignment(id);
}

// Add Task Directly From Interface
function renderNewTaskPeople() {
  renderNewTaskPersonButtons("addStudentButtons", data.students, pendingNewAssignees, selected => {
    pendingNewAssignees = selected;
    renderNewTaskPeople();
  });
  renderNewTaskPersonButtons("addMentorButtons", data.mentors, pendingNewMentors, selected => {
    pendingNewMentors = selected;
    renderNewTaskPeople();
  });
}

function renderNewTaskPersonButtons(containerId, people, selected, onChange) {
  const container = document.getElementById(containerId);
  if (!container) return;
  container.innerHTML = "";

  people.forEach(name => {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "person-btn" + (selected.includes(name) ? " selected" : "");
    button.textContent = name;
    button.addEventListener("click", () => onChange(selected.includes(name)
      ? selected.filter(item => item !== name)
      : [...selected, name]));
    container.appendChild(button);
  });

  if (!people.length) {
    const empty = document.createElement("div");
    empty.className = "people-hint";
    empty.textContent = "No names loaded from the People sheet.";
    container.appendChild(empty);
  }
}

function openAddTaskModal() {
  document.getElementById("addTitle").value = "";
  document.getElementById("addDesc").value = "";
  document.getElementById("addCategory").value = "Mechanical";
  document.getElementById("addPriority").value = "medium";
  document.getElementById("addDue").value = "";
  document.getElementById("addStatus").value = "todo";
  pendingNewAssignees = [];
  pendingNewMentors = [];
  renderNewTaskPeople();
  openModal("addTaskModal");
  setTimeout(() => {
    const input = document.getElementById("addTitle");
    if (input) input.focus();
  }, 100);
}

function createNewTask() {
  const title = document.getElementById("addTitle").value.trim();
  if (!title) {
    alert("Please enter a task title.");
    return;
  }

  let maxId = 0;
  data.tasks.forEach(t => {
    const n = Number(t.id);
    if (!isNaN(n) && n > maxId) maxId = n;
  });
  const newId = maxId > 0 ? maxId + 1 : Date.now();

  const newTask = {
    id: newId,
    title: title,
    desc: document.getElementById("addDesc").value.trim(),
    category: document.getElementById("addCategory").value,
    priority: document.getElementById("addPriority").value,
    due: document.getElementById("addDue").value,
    status: document.getElementById("addStatus").value,
    assignee: pendingNewAssignees.join(", "),
    mentor: pendingNewMentors.join(", "),
    blockedBy: "",
    blockedById: ""
  };

  data.tasks.push(newTask);
  render();
  syncToSheets("add", newTask);
  closeModal("addTaskModal");
}

// Blocker Prompt Modal Handlers
function openBlockerPrompt(id) {
  const task = data.tasks.find(t => t.id === id);
  if (!task) return;
  pendingBlockTaskId = id;

  document.getElementById("blockerTaskSummary").innerHTML = `
    <strong>${escapeHtml(task.title)}</strong>
    <span>${escapeHtml(task.category)} • ${task.priority.toUpperCase()} priority</span>`;

  const bSelect = document.getElementById("promptBlockedBySelect");
  bSelect.innerHTML = '<option value="">-- None / External Issue --</option>';
  
  const blockerOptions = data.tasks.filter(x => x.id !== task.id && x.status !== "done");
  blockerOptions.forEach(other => {
    const opt = document.createElement("option");
    opt.value = String(other.id);
    opt.textContent = other.title + " (" + other.category + ")";
    if (String(task.blockedById || "") === String(other.id) ||
        (!task.blockedById && task.blockedBy === other.title)) opt.selected = true;
    bSelect.appendChild(opt);
  });

  openModal("blockerPromptModal");
}

function setBlocker(task, blockerId) {
  if (!blockerId) {
    task.blockedById = "";
    task.blockedBy = "";
    return;
  }
  const blocker = getTaskById(blockerId);
  task.blockedById = Number(blockerId);
  task.blockedBy = blocker ? blocker.title : "";
}

function confirmBlockerPrompt() {
  const task = data.tasks.find(t => t.id === pendingBlockTaskId);
  if (task) {
    task.status = "blocked";
    setBlocker(task, document.getElementById("promptBlockedBySelect").value);
    render();
    syncToSheets("update", task);
  }
  closeModal("blockerPromptModal");
  pendingBlockTaskId = null;
}

function cancelBlockerPrompt() {
  closeModal("blockerPromptModal");
  pendingBlockTaskId = null;
  render();
}

// Assignment Modal (Supports Multiple Students & Multiple Mentors)
function openAssignment(id) {
  const task = data.tasks.find(t => t.id === id);
  if (!task) return;
  activeTaskId = id;
  
  pendingAssignees = task.assignee 
    ? task.assignee.split(",").map(s => s.trim()).filter(Boolean)
    : [];
  pendingMentors = task.mentor 
    ? task.mentor.split(",").map(s => s.trim()).filter(Boolean)
    : [];

  pendingNewAssignees = [];
  pendingNewMentors = [];
  renderStudentButtons();
  renderMentorButtons();
  openModal("assignModal");
}

function renderStudentButtons() {
  const sWrap = document.getElementById("studentButtons");
  sWrap.innerHTML = "";
  
  data.students.forEach(name => {
    const isSelected = pendingAssignees.includes(name);
    const b = document.createElement("button");
    b.className = "person-btn" + (isSelected ? " selected" : "");
    b.textContent = name;
    b.onclick = () => {
      if (pendingAssignees.includes(name)) {
        pendingAssignees = pendingAssignees.filter(n => n !== name);
      } else {
        pendingAssignees.push(name);
      }
      renderStudentButtons();
    };
    sWrap.appendChild(b);
  });

  const clearBtn = document.createElement("button");
  clearBtn.className = "person-btn" + (pendingAssignees.length === 0 ? " selected" : "");
  clearBtn.textContent = "Clear All";
  clearBtn.onclick = () => {
    pendingAssignees = [];
    renderStudentButtons();
  };
  sWrap.appendChild(clearBtn);
}

function renderMentorButtons() {
  const mWrap = document.getElementById("mentorButtons");
  mWrap.innerHTML = "";

  data.mentors.forEach(name => {
    const isSelected = pendingMentors.includes(name);
    const b = document.createElement("button");
    b.className = "person-btn" + (isSelected ? " selected" : "");
    b.textContent = name;
    b.onclick = () => {
      if (pendingMentors.includes(name)) {
        pendingMentors = pendingMentors.filter(n => n !== name);
      } else {
        pendingMentors.push(name);
      }
      renderMentorButtons();
    };
    mWrap.appendChild(b);
  });

  const unMentor = document.createElement("button");
  unMentor.className = "person-btn" + (pendingMentors.length === 0 ? " selected" : "");
  unMentor.textContent = "Clear / None";
  unMentor.onclick = () => {
    pendingMentors = [];
    renderMentorButtons();
  };
  mWrap.appendChild(unMentor);
}

function confirmAssignment() {
  const task = data.tasks.find(x => x.id === activeTaskId);
  if (task) {
    task.assignee = pendingAssignees.join(", ");
    task.mentor = pendingMentors.join(", ");
    render();
    syncToSheets("update", task);
  }
  closeModal("assignModal");
}

function toggleBlockedByField() {
  const status = document.getElementById("editStatus").value;
  document.getElementById("blockedByContainer").style.display = status === "blocked" ? "flex" : "none";
}

function openEditModal(id) {
  const t = data.tasks.find(x => x.id === id);
  if (!t) return;
  activeTaskId = id;

  // Reset delete button confirmation state
  const delBtn = document.getElementById("deleteTaskBtn");
  if (delBtn) {
    delBtn.dataset.confirming = "false";
    delBtn.textContent = "Delete Task";
    delBtn.classList.remove("danger-btn-confirm");
  }

  document.getElementById("editTitle").value = t.title;
  document.getElementById("editDesc").value = t.desc || "";
  document.getElementById("editCategory").value = t.category;
  document.getElementById("editPriority").value = t.priority;
  
  let dateVal = "";
  if (t.due) {
    const d = new Date(t.due);
    if (!isNaN(d.getTime())) {
      dateVal = d.toISOString().split("T")[0];
    } else if (/^\d{4}-\d{2}-\d{2}$/.test(t.due)) {
      dateVal = t.due;
    }
  }
  document.getElementById("editDue").value = dateVal;
  document.getElementById("editStatus").value = t.status;

  const bSelect = document.getElementById("editBlockedBy");
  bSelect.innerHTML = '<option value="">-- None / External Block --</option>';
  data.tasks.filter(x => x.id !== id && x.status !== "done").forEach(other => {
    const opt = document.createElement("option");
    opt.value = String(other.id);
    opt.textContent = other.title + " (" + other.category + ")";
    if (String(t.blockedById || "") === String(other.id) ||
        (!t.blockedById && t.blockedBy === other.title)) opt.selected = true;
    bSelect.appendChild(opt);
  });

  toggleBlockedByField();
  openModal("editModal");
}

function saveTaskDetails() {
  const title = document.getElementById("editTitle").value.trim();
  if (!title) { alert("Please enter a title."); return; }
  const t = data.tasks.find(x => String(x.id) === String(activeTaskId));
  if (t) {
    const previousTitle = t.title;
    t.title = title;
    t.desc = document.getElementById("editDesc").value.trim();
    t.category = document.getElementById("editCategory").value;
    t.priority = document.getElementById("editPriority").value;
    t.due = document.getElementById("editDue").value;
    t.status = document.getElementById("editStatus").value;

    if (t.status === "blocked") {
      setBlocker(t, document.getElementById("editBlockedBy").value);
    } else {
      t.blockedById = "";
      t.blockedBy = "";
    }

    data.tasks.forEach(dependent => {
      if (!dependent.blockedById && dependent.blockedBy === previousTitle) {
        dependent.blockedById = Number(t.id);
        dependent.blockedBy = title;
        syncToSheets("update", dependent);
      }
    });

    render();
    syncToSheets("update", t);
  }
  closeModal("editModal");
}

// In-DOM 2-Tap Delete: Immune to Android fullscreen dialog suppression
function deleteTask() {
  if (!activeTaskId) return;
  const delBtn = document.getElementById("deleteTaskBtn");
  
  if (delBtn.dataset.confirming !== "true") {
    delBtn.dataset.confirming = "true";
    delBtn.textContent = "⚠️ Tap Again to Delete";
    delBtn.classList.add("danger-btn-confirm");
    setTimeout(() => {
      if (delBtn && delBtn.dataset.confirming === "true") {
        delBtn.dataset.confirming = "false";
        delBtn.textContent = "Delete Task";
        delBtn.classList.remove("danger-btn-confirm");
      }
    }, 4500);
    return;
  }

  const idToDelete = activeTaskId;
  data.tasks = data.tasks.filter(t => t.id !== idToDelete);
  render();
  syncToSheets("delete", idToDelete);
  closeModal("editModal");
}

// Smart "What Should I Do?" (Open tasks + active In-Progress pairing opportunities)
function openClaim() {
  const available = data.tasks.filter(t => t.status === "todo" || t.status === "backlog");
  const sorted = sortTasks(available);
  const inProgress = data.tasks.filter(t => t.status === "progress");
  const content = document.getElementById("claimContent");

  let html = "";

  if (sorted.length > 0) {
    html += `<div class="claim-section-title">🚀 Open Tasks (Ready to Start)</div>`;
    html += sorted.slice(0, 6).map(t => `
      <div class="claim-card" style="cursor:pointer" onclick="closeModal('claimModal'); moveTask(${t.id},'progress')">
        <strong>${escapeHtml(t.title)}</strong>
        <span>${escapeHtml(t.category)} • ${(t.priority||'medium').toUpperCase()} priority${t.mentor ? " • " + escapeHtml(t.mentor) : ""}</span>
      </div>`).join("");
  }

  if (inProgress.length > 0) {
    html += `<div class="claim-section-title" style="margin-top:${sorted.length ? '18px' : '0'}; color:var(--orange);">🤝 Team Up! Active Tasks You Can Help With</div>`;
    html += inProgress.slice(0, 6).map(t => `
      <div class="claim-card" style="cursor:pointer; border-left-color: var(--orange);" onclick="closeModal('claimModal'); openAssignment(${t.id})">
        <strong>${escapeHtml(t.title)}</strong>
        <span>${escapeHtml(t.category)} • With: <strong>${escapeHtml(t.assignee || 'Unassigned')}</strong>${t.mentor ? " • Mentor: " + escapeHtml(t.mentor) : ""}</span>
        <div style="font-size:13px; color:var(--blue); margin-top:4px; font-weight:700;">Tap to add yourself as an assignee ➔</div>
      </div>`).join("");
  }

  if (!sorted.length && !inProgress.length) {
    html = `<div class="empty">No tasks open right now! Check in with your subteam lead, mentor, or help organize the shop! 🛠️🎉</div>`;
  }

  content.innerHTML = html;
  openModal("claimModal");
}

function openSettings() {
  document.getElementById("apiUrlInput").value = API_URL;
  document.getElementById("pollIntervalSelect").value = String(pollInterval);
  openModal("settingsModal");
}

function saveSettings() {
  const url = document.getElementById("apiUrlInput").value.trim();
  const interval = Number(document.getElementById("pollIntervalSelect").value);
  API_URL = url;
  pollInterval = interval;
  localStorage.setItem("ttt_sheets_api_url", url);
  localStorage.setItem("ttt_poll_interval", String(interval));
  resetPollTimer();
  fetchTasksFromSheets(true);
  closeModal("settingsModal");
}

function getTaskById(id) {
  return data.tasks.find(task => String(task.id) === String(id));
}

function resolveBlockerName(blockedTask) {
  if (blockedTask.blockedById) {
    const blocker = getTaskById(blockedTask.blockedById);
    if (blocker) return blocker.title;
  }
  return blockedTask.blockedBy || "";
}

function openModal(id){ document.getElementById(id).classList.add("open"); }
function closeModal(id){ document.getElementById(id).classList.remove("open"); }
document.querySelectorAll(".modal-backdrop").forEach(b => b.addEventListener("pointerdown", e => { if (e.target === b) b.classList.remove("open"); }));

function formatDate(s) {
  if (!s) return "";
  const d = new Date(s);
  if (isNaN(d.getTime())) return String(s);
  return d.toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
}

function escapeHtml(s){
  return String(s ?? "").replace(/[&<>"']/g, m => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#039;"}[m]));
}

// Gantt chart functions
function normalizeGanttRow(row) {
  const fields = Object.fromEntries(Object.entries(row || {}).map(([key, value]) => [
    key.toLowerCase().replace(/[^a-z0-9]/g, ""), value
  ]));
  const get = (...keys) => {
    for (const key of keys) {
      const value = fields[key];
      if (value !== undefined && value !== null && String(value).trim()) return String(value).trim();
    }
    return "";
  };
  const start = get("startdate", "start");
  const end = get("targetdate", "enddate", "target", "end");
  return {
    id: get("id"),
    goal: get("goalphase", "goal", "phase", "title", "task"),
    workstream: get("workstream", "group", "category", "team") || "Roadmap",
    start,
    end,
    startTime: parseGanttDate(start),
    endTime: parseGanttDate(end),
    status: get("status") || "Planned",
    lead: get("lead", "owner"),
    notes: get("notes")
  };
}

function normalizeCompetition(row) {
  const fields = Object.fromEntries(Object.entries(row || {}).map(([key, value]) => [
    key.toLowerCase().replace(/[^a-z0-9]/g, ""), value
  ]));
  const name = fields.competition || fields.event || fields.name || fields.title || "Competition";
  const start = fields.startdate || fields.start || fields.date || fields.competitiondate || fields.eventdate || "";
  const end = fields.enddate || fields.end || start;
  return { name: String(name).trim(), start: String(start).trim(), end: String(end).trim(), startTime: parseGanttDate(start), endTime: parseGanttDate(end) };
}

function parseGanttDate(value) {
  if (!value) return NaN;
  const match = String(value).match(/^([0-9]{4})-([0-9]{1,2})-([0-9]{1,2})/);
  const date = match ? new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]))) : new Date(value);
  return Number.isNaN(date.getTime()) ? NaN : Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate());
}

function renderGantt() {
  const chart = document.getElementById("ganttChart");
  if (!chart) return;
  chart.innerHTML = "";
  if (!ganttAvailable) {
    chart.innerHTML = '<div class="gantt-message"><strong>Gantt data is not connected yet.</strong><span>Update the Apps Script response to include a <code>gantt</code> array.</span></div>';
    return;
  }

  const rows = data.gantt.filter(row => row.goal && Number.isFinite(row.startTime) && Number.isFinite(row.endTime) && row.endTime >= row.startTime).sort((a, b) => a.startTime - b.startTime);
  const competitions = data.competitions.filter(event => event.name && Number.isFinite(event.startTime) && Number.isFinite(event.endTime) && event.endTime >= event.startTime).sort((a, b) => a.startTime - b.startTime);
  if (!rows.length && !competitions.length) {
    chart.innerHTML = '<div class="gantt-message"><strong>No dated goals yet.</strong><span>Add Start Date and Target Date values to the Gantt sheet.</span></div>';
    return;
  }

  const day = 86400000;
  const allStarts = [...rows.map(row => row.startTime), ...competitions.map(event => event.startTime)];
  const allEnds = [...rows.map(row => row.endTime + day), ...competitions.map(event => event.endTime + day)];
  const fullStart = Math.min(...allStarts);
  const fullEnd = Math.max(...allEnds);
  const fullDuration = Math.max(day, fullEnd - fullStart);
  let rangeStartTime = fullStart;
  let rangeEndTime = fullEnd;

  if (ganttCustomStart && ganttCustomEnd) {
    const customStart = parseGanttDate(ganttCustomStart);
    const customEnd = parseGanttDate(ganttCustomEnd);
    if (Number.isFinite(customStart) && Number.isFinite(customEnd) && customEnd >= customStart) {
      rangeStartTime = customStart;
      rangeEndTime = customEnd + day;
    }
  } else {
    const zoomRatio = Math.pow(1 - ganttZoom / 100, 1.7);
    const visibleDuration = Math.max(14 * day, fullDuration * zoomRatio);
    const maxStart = Math.max(fullStart, fullEnd - visibleDuration);
    rangeStartTime = Math.floor((fullStart + (maxStart - fullStart) * ganttFocus / 100) / day) * day;
    rangeEndTime = Math.min(fullEnd, rangeStartTime + visibleDuration);
  }

  const rangeDuration = Math.max(day, rangeEndTime - rangeStartTime);
  const visibleDays = Math.ceil(rangeDuration / day);
  let unitDays = 30;
  let unitWidth = 132;
  let unitLabel = date => date.toLocaleDateString("en-US", { month: "long", year: "numeric", timeZone: "UTC" });
  if (visibleDays <= 35) {
    unitDays = 1; unitWidth = 68;
    unitLabel = date => date.toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
  } else if (visibleDays <= 90) {
    unitDays = 7; unitWidth = 82;
    unitLabel = date => date.toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
  }

  const units = [];
  for (let cursor = rangeStartTime; cursor < rangeEndTime; cursor += unitDays * day) units.push(cursor);
  if (!units.length) units.push(rangeStartTime);
  const axisDuration = units.length * unitDays * day;

  const grid = document.createElement("div");
  grid.className = "gantt-grid";
  grid.style.setProperty("--unit-count", units.length);
  grid.style.setProperty("--unit-width", `${unitWidth}px`);
  const heading = document.createElement("div");
  heading.className = "gantt-heading";
  heading.textContent = "GOAL / PHASE";
  const header = document.createElement("div");
  header.className = "gantt-timeline-header";
  const unitRow = document.createElement("div");
  unitRow.className = "gantt-unit-row";
  units.forEach(unitTime => {
    const cell = document.createElement("div");
    cell.className = "gantt-unit";
    cell.textContent = unitLabel(new Date(unitTime));
    unitRow.appendChild(cell);
  });
  header.appendChild(unitRow);
  grid.append(heading, header);

  const body = document.createElement("div");
  body.className = "gantt-body";
  body.style.setProperty("--unit-count", units.length);
  body.style.setProperty("--unit-width", `${unitWidth}px`);
  const groups = new Map();
  rows.forEach(row => {
    if (!groups.has(row.workstream)) groups.set(row.workstream, []);
    groups.get(row.workstream).push(row);
  });
  const colors = ["blue", "orange", "green", "red"];

  [...groups.entries()].forEach(([workstream, groupRows], groupIndex) => {
    const collapsed = ganttCollapsed.has(workstream);
    const groupHeader = document.createElement("button");
    groupHeader.type = "button";
    groupHeader.className = `gantt-group gantt-color-${colors[groupIndex % colors.length]}`;
    groupHeader.setAttribute("aria-expanded", String(!collapsed));
    groupHeader.innerHTML = `<span class="gantt-collapse-icon">${collapsed ? "▶" : "▼"}</span><span class="gantt-group-dot"></span><strong>${escapeHtml(workstream)}</strong><span class="gantt-group-count">${groupRows.length}</span>`;
    groupHeader.addEventListener("click", () => {
      collapsed ? ganttCollapsed.delete(workstream) : ganttCollapsed.add(workstream);
      renderGantt();
    });
    body.appendChild(groupHeader);
    if (collapsed) return;

    groupRows.forEach(row => {
      const label = document.createElement("div");
      label.className = `gantt-row-label gantt-color-${colors[groupIndex % colors.length]}`;
      label.innerHTML = `<strong>${escapeHtml(row.goal)}</strong><span>${formatDate(row.start)} – ${formatDate(row.end)}</span>${row.lead ? `<small>${escapeHtml(row.lead)} · ${escapeHtml(row.status)}</small>` : `<small>${escapeHtml(row.status)}</small>`}`;
      const track = document.createElement("div");
      track.className = "gantt-track";
      track.style.setProperty("--unit-count", units.length);
      track.style.setProperty("--unit-width", `${unitWidth}px`);

      const bar = document.createElement("div");
      const statusClass = row.status.toLowerCase().replace(/[^a-z0-9]+/g, "-");
      bar.className = `gantt-bar gantt-color-${colors[groupIndex % colors.length]} status-${statusClass}`;
      const barStart = Math.max(row.startTime, rangeStartTime);
      const barEnd = Math.min(row.endTime + day, rangeEndTime);
      if (barEnd > barStart) {
        bar.style.left = `${((barStart - rangeStartTime) / axisDuration) * 100}%`;
        bar.style.width = `${((barEnd - barStart) / axisDuration) * 100}%`;
        bar.title = `${row.goal}: ${formatDate(row.start)} – ${formatDate(row.end)}${row.notes ? ` | ${row.notes}` : ""}`;
        track.appendChild(bar);
      }

      const todayTime = parseGanttDate(new Date().toISOString().slice(0, 10));
      if (todayTime >= rangeStartTime && todayTime < rangeEndTime) {
        const todayLine = document.createElement("span");
        todayLine.className = "gantt-today";
        todayLine.style.left = `${((todayTime - rangeStartTime) / axisDuration) * 100}%`;
        track.appendChild(todayLine);
      }
      body.append(label, track);
    });
  });

  const milestoneLayer = document.createElement("div");
  milestoneLayer.className = "gantt-milestones";
  competitions.forEach(event => {
    const markerStart = Math.max(event.startTime, rangeStartTime);
    const markerEnd = Math.min(event.endTime + day, rangeEndTime);
    if (markerEnd <= markerStart) return;
    const marker = document.createElement("div");
    marker.className = "gantt-milestone";
    marker.style.left = `${((markerStart - rangeStartTime) / axisDuration) * 100}%`;
    marker.style.width = `${((markerEnd - markerStart) / axisDuration) * 100}%`;
    marker.innerHTML = `<span class="gantt-milestone-label">${escapeHtml(event.name)}</span><span class="gantt-milestone-band"></span>`;
    milestoneLayer.appendChild(marker);
  });
  body.appendChild(milestoneLayer);
  grid.appendChild(body);
  chart.appendChild(grid);

  const rangeLabel = document.getElementById("ganttRangeLabel");
  if (rangeLabel) rangeLabel.textContent = `${formatDate(new Date(rangeStartTime).toISOString().slice(0, 10))} – ${formatDate(new Date(rangeEndTime - day).toISOString().slice(0, 10))}`;
}

function setActiveView(view) {
  const isKanban = view === "kanban";
  document.getElementById("kanbanTab").classList.toggle("active", isKanban);
  document.getElementById("kanbanTab").setAttribute("aria-selected", String(isKanban));
  document.getElementById("ganttTab").classList.toggle("active", !isKanban);
  document.getElementById("ganttTab").setAttribute("aria-selected", String(!isKanban));
  document.getElementById("board").hidden = !isKanban;
  document.getElementById("ganttView").hidden = isKanban;
  ["addTaskBtn", "toggleBacklogBtn", "claimBtn"].forEach(id => {
    const button = document.getElementById(id);
    if (button) button.classList.toggle("view-hidden", !isKanban);
  });
  document.getElementById("footerHelp").textContent = isKanban
    ? "Drag left bar to move • Swipe list to scroll • Tap to assign • ✏️ to edit"
    : "Drag the zoom slider or enter exact dates • Click category names to collapse them";
  if (!isKanban) renderGantt();
}

// Event Listeners for Timeline Controls
document.getElementById("kanbanTab").addEventListener("click", () => setActiveView("kanban"));
document.getElementById("ganttTab").addEventListener("click", () => setActiveView("gantt"));

document.getElementById("ganttZoom").addEventListener("input", e => {
  ganttZoom = Number(e.target.value);
  ganttCustomStart = "";
  ganttCustomEnd = "";
  document.getElementById("ganttStartDate").value = "";
  document.getElementById("ganttEndDate").value = "";
  renderGantt();
});

document.getElementById("ganttFocus").addEventListener("input", e => {
  ganttFocus = Number(e.target.value);
  renderGantt();
});

["ganttStartDate", "ganttEndDate"].forEach(id => {
  document.getElementById(id).addEventListener("change", () => {
    ganttCustomStart = document.getElementById("ganttStartDate").value;
    ganttCustomEnd = document.getElementById("ganttEndDate").value;
    renderGantt();
  });
});

document.getElementById("ganttResetBtn").addEventListener("click", () => {
  ganttZoom = 0;
  ganttFocus = 0;
  ganttCustomStart = "";
  ganttCustomEnd = "";
  document.getElementById("ganttZoom").value = "0";
  document.getElementById("ganttFocus").value = "0";
  document.getElementById("ganttStartDate").value = "";
  document.getElementById("ganttEndDate").value = "";
  renderGantt();
});

// Boot
updateBacklogBtn();
fetchTasksFromSheets(false);
resetPollTimer();