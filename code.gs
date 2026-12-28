const SHEET_TASKS = "Tasks";
const SHEET_PEOPLE = "People";
const SHEET_GANTT = "Gantt";
const SHEET_COMPETITIONS = "Competitions";

function doGet(e) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const taskSheet = ss.getSheetByName(SHEET_TASKS);
  const peopleSheet = ss.getSheetByName(SHEET_PEOPLE);
  const ganttSheet = ss.getSheetByName(SHEET_GANTT);
  const competitionsSheet = ss.getSheetByName(SHEET_COMPETITIONS);

  const taskData = taskSheet ? taskSheet.getDataRange().getValues() : [];

  // Normalize headers: lowercase, trimmed
  const rawHeaders = taskData.length ? taskData[0] : [];
  const headers = rawHeaders.map(h => String(h).trim().toLowerCase());

  const col = {
    id: headers.indexOf("id"),
    title: headers.indexOf("title"),
    desc: headers.findIndex(h => h === "desc" || h === "description"),
    category: headers.indexOf("category"),
    priority: headers.indexOf("priority"),
    status: headers.indexOf("status"),
    assignee: headers.findIndex(h => h === "assignee" || h === "assignees"),
    mentor: headers.findIndex(h => h === "mentor" || h === "mentors"),
    due: headers.findIndex(h => h === "due" || h === "due date"),
    blocked: headers.findIndex(h => h.indexOf("block") !== -1)
  };

  const tasks = [];
  for (let i = 1; i < taskData.length; i++) {
    const row = taskData[i];
    const idVal = col.id !== -1 ? row[col.id] : "";
    const titleVal = col.title !== -1 ? row[col.title] : "";
    if (!idVal && !titleVal) continue;

    let dueStr = "";
    if (col.due !== -1 && row[col.due]) {
      const d = new Date(row[col.due]);
      dueStr = !isNaN(d.getTime()) ? Utilities.formatDate(d, "UTC", "yyyy-MM-dd") : String(row[col.due]);
    }

    tasks.push({
      id: Number(idVal) || idVal,
      title: String(titleVal || ""),
      desc: col.desc !== -1 ? String(row[col.desc] || "") : "",
      category: col.category !== -1 ? String(row[col.category] || "Other") : "Other",
      priority: col.priority !== -1 ? String(row[col.priority] || "medium").toLowerCase() : "medium",
      status: col.status !== -1 ? String(row[col.status] || "todo").toLowerCase() : "todo",
      assignee: col.assignee !== -1 ? String(row[col.assignee] || "") : "",
      mentor: col.mentor !== -1 ? String(row[col.mentor] || "") : "",
      due: dueStr,
      blockedBy: col.blocked !== -1 ? String(row[col.blocked] || "") : ""
    });
  }

  let students = [];
  let mentors = [];
  if (peopleSheet) {
    const pData = peopleSheet.getDataRange().getValues();
    for (let i = 1; i < pData.length; i++) {
      if (pData[i][0]) students.push(String(pData[i][0]));
      if (pData[i][1]) mentors.push(String(pData[i][1]));
    }
  }

  const gantt = [];
  if (ganttSheet) {
    const ganttData = ganttSheet.getDataRange().getValues();
    if (ganttData.length > 1) {
      const ganttHeaders = ganttData[0].map(h => String(h).trim().toLowerCase());
      const findGanttColumn = names => ganttHeaders.findIndex(h => names.includes(h));
      const ganttCol = {
        id: findGanttColumn(["id"]),
        goal: findGanttColumn(["goal / phase", "goal", "phase", "title", "task"]),
        workstream: findGanttColumn(["workstream", "group", "category", "team"]),
        start: findGanttColumn(["start date", "start"]),
        target: findGanttColumn(["target date", "end date", "target", "end"]),
        status: findGanttColumn(["status"]),
        lead: findGanttColumn(["lead", "owner"]),
        notes: findGanttColumn(["notes"])
      };
      const timeZone = ss.getSpreadsheetTimeZone();
      const formatGanttDate = value => {
        if (!value) return "";
        if (value instanceof Date && !isNaN(value.getTime())) {
          return Utilities.formatDate(value, timeZone, "yyyy-MM-dd");
        }
        return String(value).trim();
      };

      for (let i = 1; i < ganttData.length; i++) {
        const row = ganttData[i];
        const goal = ganttCol.goal !== -1 ? String(row[ganttCol.goal] || "").trim() : "";
        if (!goal) continue;

        gantt.push({
          id: ganttCol.id !== -1 ? String(row[ganttCol.id] || "") : "",
          goalPhase: goal,
          workstream: ganttCol.workstream !== -1 ? String(row[ganttCol.workstream] || "Roadmap") : "Roadmap",
          startDate: ganttCol.start !== -1 ? formatGanttDate(row[ganttCol.start]) : "",
          targetDate: ganttCol.target !== -1 ? formatGanttDate(row[ganttCol.target]) : "",
          status: ganttCol.status !== -1 ? String(row[ganttCol.status] || "Planned") : "Planned",
          lead: ganttCol.lead !== -1 ? String(row[ganttCol.lead] || "") : "",
          notes: ganttCol.notes !== -1 ? String(row[ganttCol.notes] || "") : ""
        });
      }
    }
  }

  const competitions = [];
  if (competitionsSheet) {
    const competitionData = competitionsSheet.getDataRange().getValues();
    if (competitionData.length > 1) {
      const competitionHeaders = competitionData[0].map(h => String(h).trim().toLowerCase());
      const nameCol = competitionHeaders.findIndex(h => ["competition", "event", "name", "title"].includes(h));
      const startCol = competitionHeaders.findIndex(h => ["start date", "start", "date", "competition date", "event date"].includes(h));
      const endCol = competitionHeaders.findIndex(h => ["end date", "end"].includes(h));
      const timeZone = ss.getSpreadsheetTimeZone();
      const formatCompetitionDate = value => {
        if (!value) return "";
        if (value instanceof Date && !isNaN(value.getTime())) {
          return Utilities.formatDate(value, timeZone, "yyyy-MM-dd");
        }
        return String(value).trim();
      };

      for (let i = 1; i < competitionData.length; i++) {
        const row = competitionData[i];
        const name = nameCol !== -1 ? String(row[nameCol] || "").trim() : "";
        const startValue = startCol !== -1 ? row[startCol] : "";
        const endValue = endCol !== -1 ? row[endCol] : startValue;
        if (!name || !startValue) continue;

        competitions.push({
          competition: name,
          startDate: formatCompetitionDate(startValue),
          endDate: formatCompetitionDate(endValue || startValue)
        });
      }
    }
  }

  return ContentService.createTextOutput(JSON.stringify({ tasks, students, mentors, gantt, competitions }))
    .setMimeType(ContentService.MimeType.JSON);
}

function doPost(e) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const taskSheet = ss.getSheetByName("Tasks");
  const data = JSON.parse(e.postData.contents);

  const rows = taskSheet.getDataRange().getValues();
  const headers = rows[0].map(h => String(h).trim().toLowerCase());

  const col = {
    id: headers.indexOf("id"),
    title: headers.indexOf("title"),
    desc: headers.findIndex(h => h === "desc" || h === "description"),
    category: headers.indexOf("category"),
    priority: headers.indexOf("priority"),
    status: headers.indexOf("status"),
    assignee: headers.findIndex(h => h === "assignee" || h === "assignees"),
    mentor: headers.findIndex(h => h === "mentor" || h === "mentors"),
    due: headers.findIndex(h => h === "due" || h === "due date"),
    blocked: headers.findIndex(h => h.indexOf("block") !== -1)
  };

  function createRowArray(t) {
    const newRow = new Array(headers.length).fill("");
    if (col.id !== -1) newRow[col.id] = t.id;
    if (col.title !== -1) newRow[col.title] = t.title || "";
    if (col.desc !== -1) newRow[col.desc] = t.desc || "";
    if (col.category !== -1) newRow[col.category] = t.category || "Other";
    if (col.priority !== -1) newRow[col.priority] = t.priority || "medium";
    if (col.status !== -1) newRow[col.status] = t.status || "todo";
    if (col.assignee !== -1) newRow[col.assignee] = t.assignee || "";
    if (col.mentor !== -1) newRow[col.mentor] = t.mentor || "";
    if (col.due !== -1) newRow[col.due] = t.due || "";
    if (col.blocked !== -1) newRow[col.blocked] = t.blockedBy || "";
    return newRow;
  }

  if (data.action === "add") {
    taskSheet.appendRow(createRowArray(data.task));
  } else if (data.action === "update") {
    const t = data.task;
    for (let i = 1; i < rows.length; i++) {
      if (String(rows[i][col.id]) === String(t.id)) {
        const rowIndex = i + 1;
        const updatedRow = createRowArray(t);
        taskSheet.getRange(rowIndex, 1, 1, updatedRow.length).setValues([updatedRow]);
        break;
      }
    }
  } else if (data.action === "delete") {
    for (let i = 1; i < rows.length; i++) {
      if (String(rows[i][col.id]) === String(data.id)) {
        taskSheet.deleteRow(i + 1);
        break;
      }
    }
  }

  return ContentService.createTextOutput(JSON.stringify({ status: "success" }))
    .setMimeType(ContentService.MimeType.JSON);
}