(function () {
  'use strict';

  const MODULE = 'modules/notes-studio/main.js';
  const pending = new Map();
  const { h, t, toast } = ui;
  let currentDialog;

  function threadKey(writer) {
    return JSON.stringify([writer.agent, writer.thread]);
  }

  function promptFor(request, document) {
    const target = JSON.stringify({ id: document.id, rev: document.rev, kind: document.kind });
    return [
      'Prepare the document requested by the owner in the Notes module.',
      'Research the subject with the tools available to you when the requested facts need verification.',
      'If the result depends on unresolved requirements, use ask_owner to ask a question before drafting.',
      'Write in the language of the request. Organize the useful content with Markdown headings, links, tables, lists or checklists as appropriate.',
      'Use Mermaid fenced blocks when a diagram helps. Link to sources where you rely on them.',
      '',
      'Notes destination: ' + target,
      'Use js_eval and require("modules/notes-studio/main.js"). Read get({id}) before updating the draft.',
      'If its rev is different from the revision above, ask the owner before overwriting their edits.',
      'Write the complete Markdown to save({id, rev, title, body, tags, kind}). Keep the destination id.',
      'After saving, tell the owner briefly that the document is ready and mention any unresolved limitations.',
      '',
      'Owner’s brief:',
      request,
    ].join('\n');
  }

  async function openChat(writer) {
    if (!writer?.agent || !writer.thread) return false;
    await axiko.native('agent.openThread', writer.agent, writer.thread);
    return axiko.native('ui.chat', true, writer.agent);
  }

  axiko.on('agent', async event => {
    if (event?.type !== 'idle') return;
    const key = threadKey(event);
    const entry = pending.get(key);
    if (!entry) return;
    pending.delete(key);
    try {
      const doc = await axiko.call(MODULE, 'get', { id: entry.id });
      if (doc && doc.rev !== entry.rev) entry.onUpdated?.(doc);
    } catch (error) {
      toast(error.message || t('Could not refresh the draft.'));
    }
  });

  async function open({ kind = 'document', onDraft, onUpdated } = {}) {
    if (currentDialog) return;
    const select = h('select', { class: 'input', required: true, disabled: true });
    const request = h('textarea', {
      class: 'input', rows: 5, maxlength: 6000, required: true,
      placeholder: 'For example, compare three approaches and turn the result into a practical plan.',
    });
    const message = h('p', { class: 'notes-agent-error', role: 'alert', hidden: true });
    const submit = h('button', { type: 'submit', class: 'btn primary', disabled: true }, 'Start draft');
    const cancel = h('button', { type: 'button', class: 'btn' }, 'Cancel');
    const form = h('form', { class: 'notes-agent-form' },
      h('h3', { id: 'notes-agent-title' }, 'Write with an agent'),
      h('label', { class: 'notes-agent-field' }, h('span', {}, 'Agent'), select),
      h('label', { class: 'notes-agent-field' }, h('span', {}, 'What should the draft cover?'), request),
      message,
      h('div', { class: 'notes-agent-actions' }, cancel, submit));
    const dialog = h('dialog', { class: 'notes-agent-dialog', 'aria-labelledby': 'notes-agent-title' }, form);
    let busy = false;
    let draft;
    let writer;
    currentDialog = dialog;

    function showError(text) {
      message.textContent = text;
      message.hidden = false;
    }

    function setBusy(active) {
      busy = active;
      submit.disabled = active || !select.value;
      select.disabled = active || Boolean(writer);
      request.disabled = active;
      cancel.disabled = active;
      form.setAttribute('aria-busy', String(active));
    }

    cancel.onclick = () => dialog.close();
    dialog.addEventListener('cancel', event => {
      if (busy) event.preventDefault();
    });
    dialog.addEventListener('close', () => {
      if (currentDialog === dialog) currentDialog = null;
      dialog.remove();
    });
    form.onsubmit = async event => {
      event.preventDefault();
      const brief = request.value.trim();
      const agent = select.value;
      if (busy || !brief || !agent) return;
      setBusy(true);
      message.hidden = true;
      try {
        if (!writer) {
          const thread = await axiko.native('agent.newThread', agent);
          if (typeof thread !== 'string' || !thread) throw Error(t('Could not start an agent conversation.'));
          writer = { agent, thread };
        }
        if (!draft) {
          const title = brief.split(/\r?\n/)[0].slice(0, 120).trim();
          draft = await axiko.call(MODULE, 'save', { title, body: '', kind, writer });
          if (!draft?.id) throw Error(t('Could not create the draft.'));
          await onDraft?.(draft);
        }
        const key = threadKey(writer);
        pending.set(key, { id: draft.id, rev: draft.rev, onUpdated });
        try {
          const sent = await axiko.native('agent.send', writer.agent, promptFor(brief, draft), writer.thread, false);
          if (!sent) throw Error(t('Could not send the draft request.'));
        } catch (error) {
          pending.delete(key);
          throw error;
        }
        dialog.close();
        await openChat(writer);
      } catch (error) {
        if (dialog.open) showError(error.message || t('Could not send the draft request.'));
        else toast(error.message || t('Could not open the agent conversation.'));
      } finally {
        setBusy(false);
      }
    };

    document.body.append(dialog);
    dialog.showModal();
    try {
      const agents = await axiko.native('agent.list');
      if (!dialog.open) return;
      if (!Array.isArray(agents) || !agents.length) {
        showError(t('No agents are available.'));
        return;
      }
      for (const agent of agents) {
        const option = document.createElement('option');
        option.value = agent.id;
        option.textContent = agent.title || agent.id;
        select.append(option);
      }
      if (agents.some(agent => agent.id === 'axiko')) select.value = 'axiko';
      setBusy(false);
      request.focus();
    } catch (error) {
      if (dialog.open) showError(error.message || t('Could not load the agents.'));
    }
  }

  window.NotesAgent = Object.freeze({ open, openChat });
})();
