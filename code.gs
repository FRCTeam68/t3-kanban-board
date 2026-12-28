const SHEET_TASKS = "Tasks";
const SHEET_PEOPLE = "People";
const SHEET_GANTT = "Gantt";
const SHEET_COMPETITIONS = "Competitions";

const DAILY_SUMMARY_PROPERTIES = {
  slackWebhookUrl: "SLACK_WEBHOOK_URL",
  geminiApiKey: "GEMINI_API_KEY",
  geminiModel: "GEMINI_MODEL",
  hour: "DAILY_SUMMARY_HOUR",
  minute: "DAILY_SUMMARY_MINUTE",
  lastSentDate: "LAST_DAILY_SLACK_SUMMARY_DATE"
};

function ensureCompletedAtColumn_(sheet) {
  const lastColumn = sheet.getLastColumn();
  if (!lastColumn) throw new Error("The Tasks sheet must have a header row.");
  const headers = sheet.getRange(1, 1, 1, lastColumn).getValues()[0];
  const completedAtIndex = headers.findIndex(header => String(header).trim().toLowerCase() === "completed at");
  if (completedAtIndex !== -1) return completedAtIndex;
  sheet.getRange(1, lastColumn + 1).setValue("Completed At");
  return lastColumn;
}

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
    blocked: headers.findIndex(h => h.indexOf("block") !== -1),
    completedAt: headers.findIndex(h => h === "completed at")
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
      blockedBy: col.blocked !== -1 ? String(row[col.blocked] || "") : "",
      completedAt: col.completedAt !== -1 && row[col.completedAt] instanceof Date
        ? Utilities.formatDate(row[col.completedAt], ss.getSpreadsheetTimeZone(), "yyyy-MM-dd HH:mm:ss")
        : col.completedAt !== -1 ? String(row[col.completedAt] || "") : ""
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
  const taskSheet = ss.getSheetByName(SHEET_TASKS);
  if (!taskSheet) throw new Error("Tasks sheet was not found.");
  ensureCompletedAtColumn_(taskSheet);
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
    blocked: headers.findIndex(h => h.indexOf("block") !== -1),
    completedAt: headers.findIndex(h => h === "completed at")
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
    if (col.completedAt !== -1) newRow[col.completedAt] = t.completedAt || "";
    return newRow;
  }

  if (data.action === "add") {
    const newTask = data.task;
    if (String(newTask.status || "todo").toLowerCase() === "done") {
      newTask.completedAt = new Date();
    }
    taskSheet.appendRow(createRowArray(newTask));
  } else if (data.action === "update") {
    const t = data.task;
    for (let i = 1; i < rows.length; i++) {
      if (String(rows[i][col.id]) === String(t.id)) {
        const rowIndex = i + 1;
        const previousStatus = col.status !== -1 ? String(rows[i][col.status] || "").toLowerCase() : "";
        const nextStatus = String(t.status || "todo").toLowerCase();
        if (nextStatus === "done" && previousStatus !== "done") {
          t.completedAt = new Date();
        } else if (nextStatus !== "done") {
          t.completedAt = "";
        } else if (col.completedAt !== -1) {
          t.completedAt = rows[i][col.completedAt] || "";
        }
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

function setupDailySlackSummary() {
  const properties = PropertiesService.getScriptProperties();
  const webhookUrl = properties.getProperty(DAILY_SUMMARY_PROPERTIES.slackWebhookUrl);
  const apiKey = properties.getProperty(DAILY_SUMMARY_PROPERTIES.geminiApiKey);
  if (!webhookUrl || !apiKey) {
    throw new Error("Set SLACK_WEBHOOK_URL and GEMINI_API_KEY in Apps Script Project Settings first.");
  }

  const hour = Number(properties.getProperty(DAILY_SUMMARY_PROPERTIES.hour) || 17);
  const minute = Number(properties.getProperty(DAILY_SUMMARY_PROPERTIES.minute) || 0);
  if (!Number.isInteger(hour) || hour < 0 || hour > 23 || !Number.isInteger(minute) || minute < 0 || minute > 59) {
    throw new Error("DAILY_SUMMARY_HOUR must be 0-23 and DAILY_SUMMARY_MINUTE must be 0-59.");
  }

  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const taskSheet = ss.getSheetByName(SHEET_TASKS);
  if (!taskSheet) throw new Error("Tasks sheet was not found.");
  ensureCompletedAtColumn_(taskSheet);

  ScriptApp.getProjectTriggers()
    .filter(trigger => trigger.getHandlerFunction() === "sendDailySlackSummary")
    .forEach(trigger => ScriptApp.deleteTrigger(trigger));

  ScriptApp.newTrigger("sendDailySlackSummary")
    .timeBased()
    .everyDays(1)
    .atHour(hour)
    .nearMinute(minute)
    .inTimezone(ss.getSpreadsheetTimeZone())
    .create();
}

function sendDailySlackSummary() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const sheet = ss.getSheetByName(SHEET_TASKS);
  if (!sheet) throw new Error("Tasks sheet was not found.");
  const timeZone = ss.getSpreadsheetTimeZone();
  const today = Utilities.formatDate(new Date(), timeZone, "yyyy-MM-dd");
  const properties = PropertiesService.getScriptProperties();
  if (properties.getProperty(DAILY_SUMMARY_PROPERTIES.lastSentDate) === today) return;

  const values = sheet.getDataRange().getValues();
  if (values.length < 2) return;
  const headers = values[0].map(header => String(header).trim().toLowerCase());
  const titleCol = headers.indexOf("title");
  const statusCol = headers.indexOf("status");
  const completedAtCol = headers.indexOf("completed at");
  const categoryCol = headers.indexOf("category");
  const assigneeCol = headers.findIndex(header => header === "assignee" || header === "assignees");
  const descCol = headers.findIndex(header => header === "desc" || header === "description");
  if (titleCol === -1 || statusCol === -1 || completedAtCol === -1) {
    throw new Error("Tasks sheet needs Title, Status, and Completed At columns.");
  }

  const completedTasks = values.slice(1).flatMap(row => {
    const completedAt = row[completedAtCol];
    const completedDate = completedAt instanceof Date && !isNaN(completedAt.getTime())
      ? Utilities.formatDate(completedAt, timeZone, "yyyy-MM-dd")
      : String(completedAt || "").slice(0, 10);
    if (String(row[statusCol] || "").trim().toLowerCase() !== "done" || completedDate !== today) return [];
    return [{
      title: String(row[titleCol] || "").trim(),
      category: categoryCol !== -1 ? String(row[categoryCol] || "").trim() : "",
      assignees: assigneeCol !== -1 ? String(row[assigneeCol] || "").trim() : "",
      description: descCol !== -1 ? String(row[descCol] || "").trim() : ""
    }];
  }).filter(task => task.title);
  if (!completedTasks.length) return;

  const apiKey = properties.getProperty(DAILY_SUMMARY_PROPERTIES.geminiApiKey);
  const model = properties.getProperty(DAILY_SUMMARY_PROPERTIES.geminiModel) || "gemini-2.5-flash";
  const webhookUrl = properties.getProperty(DAILY_SUMMARY_PROPERTIES.slackWebhookUrl);
  if (!apiKey || !webhookUrl) throw new Error("Set SLACK_WEBHOOK_URL and GEMINI_API_KEY in Script Properties.");

  const prompt = [
    "Write a concise, readable Slack update summarizing today's completed tasks for a robotics team.",
    "Use only the supplied task information. Do not invent details. Mention notable categories or assignees where useful.",
    "Return the message text only, with a short heading and compact bullets.",
    "Tasks completed today:",
    JSON.stringify(completedTasks)
  ].join("\n\n");
  const aiResponse = UrlFetchApp.fetch(
    "https://generativelanguage.googleapis.com/v1beta/models/" + encodeURIComponent(model) + ":generateContent?key=" + encodeURIComponent(apiKey),
    {
      method: "post",
      contentType: "application/json",
      payload: JSON.stringify({ contents: [{ parts: [{ text: prompt }] }] }),
      muteHttpExceptions: true
    }
  );
  if (aiResponse.getResponseCode() < 200 || aiResponse.getResponseCode() >= 300) {
    throw new Error("Gemini request failed: " + aiResponse.getContentText());
  }
  const aiJson = JSON.parse(aiResponse.getContentText());
  const summary = aiJson.candidates?.[0]?.content?.parts?.map(part => part.text || "").join("").trim();
  if (!summary) throw new Error("Gemini returned an empty summary.");

  const slackResponse = UrlFetchApp.fetch(webhookUrl, {
    method: "post",
    contentType: "application/json",
    payload: JSON.stringify({ text: summary }),
    muteHttpExceptions: true
  });
  if (slackResponse.getResponseCode() < 200 || slackResponse.getResponseCode() >= 300) {
    throw new Error("Slack webhook failed: " + slackResponse.getContentText());
  }
  properties.setProperty(DAILY_SUMMARY_PROPERTIES.lastSentDate, today);
}