/**
 * FluentBoards kanban operations.
 * Endpoints verified against plugin source (app/Http/Routes/api.php):
 *   GET  /projects/{board_id}/                       -> BoardController@find (includes stages)
 *   POST /projects/{board_id}/tasks/                 -> TaskController@create  body: {task:{...}}
 *   POST /projects/{board_id}/tasks/{task_id}/comments -> CommentController@create body: {comment, comment_type}
 */

export async function getBoardStages(client, boardId) {
  const data = await client.rest('GET', `/projects/${boardId}/`);
  const board = data?.board || data;
  const stages = board?.stages || [];
  if (!stages.length) {
    throw new Error(`Board ${boardId} returned no stages. Response keys: ${JSON.stringify(Object.keys(data))}`);
  }
  return stages;
}

/** Match a stage by fuzzy title match, e.g. "bug" matches "Bugs", "Bug Reports". */
export function findStage(stages, keyword) {
  const kw = keyword.toLowerCase();
  const exact = stages.find((s) => (s.title || '').toLowerCase() === kw);
  if (exact) return exact;
  const partial = stages.find((s) => (s.title || '').toLowerCase().includes(kw));
  if (partial) return partial;
  return null;
}

export async function getBoardUsers(client, boardId) {
  const data = await client.rest('GET', `/projects/${boardId}/users`);
  const users = data?.users || data?.members || (Array.isArray(data) ? data : []);
  return Array.isArray(users) ? users : [];
}

/** Resolve a board member's ID by username / login / email / display name. */
export function findUserId(users, identifier) {
  const id = identifier.toLowerCase();
  const hit = users.find((u) =>
    [u.user_login, u.username, u.user_email, u.email, u.display_name]
      .filter(Boolean)
      .some((v) => String(v).toLowerCase() === id)
  );
  return hit ? Number(hit.ID ?? hit.id) : null;
}

export async function createTask(client, boardId, { title, description, stageId, priority, assigneeId }) {
  const payload = {
    task: {
      title: title.slice(0, 190),
      board_id: boardId,
      stage_id: stageId,
      description,
      priority: priority || 'medium',
      source: 'fcom-triage',
      // TaskService@createTask: a provided position triggers moveToNewPosition() — 1 = top of stage.
      position: 1,
    },
  };
  if (assigneeId) payload.task.assignees = [assigneeId];
  const data = await client.rest('POST', `/projects/${boardId}/tasks/`, payload);
  const task = data?.task || data;
  if (!task?.id) {
    throw new Error(`Task creation returned no id: ${JSON.stringify(data).slice(0, 300)}`);
  }
  return task;
}

/** Assignment endpoint is a toggle (add/remove flip) — check first, only toggle when absent. */
export async function ensureAssignee(client, boardId, taskId, userId) {
  const data = await client.rest('GET', `/projects/${boardId}/tasks/${taskId}`);
  const task = data?.task || data;
  const has = (task?.assignees || []).some((a) => Number(a.ID ?? a.id) === userId);
  if (!has) {
    await client.rest('PUT', `/projects/${boardId}/tasks/${taskId}`, { property: 'assignees', value: userId });
  }
}

export async function addTaskComment(client, boardId, taskId, text) {
  return client.rest('POST', `/projects/${boardId}/tasks/${taskId}/comments`, {
    comment: text,
    comment_type: 'comment',
  });
}
