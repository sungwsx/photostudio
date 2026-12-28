/* PhotoStudio — user ↔ Agent bidirectional selection bridge.
 *
 * The bridge owns no pixels. It packages the user's current selection and
 * comments into a stable Agent payload, then routes Agent results back to the
 * host editor for highlighting, replies, snapshots and undo.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.PhotoStudioAgentBridge = factory();
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const VERSION = '1.0.0';

  function clamp(value, min, max) {
    const n = Number(value);
    if (!Number.isFinite(n)) return min;
    return Math.max(min, Math.min(max, n));
  }

  function clone(value) {
    return value == null ? value : JSON.parse(JSON.stringify(value));
  }

  function normalizeBounds(bounds) {
    if (!bounds || typeof bounds !== 'object') return null;
    const x = Number(bounds.x);
    const y = Number(bounds.y);
    const w = Number(bounds.w != null ? bounds.w : bounds.width);
    const h = Number(bounds.h != null ? bounds.h : bounds.height);
    if (![x, y, w, h].every(Number.isFinite) || w <= 0 || h <= 0) return null;
    return { x, y, w, h };
  }

  function normalizeTarget(target) {
    const src = target && typeof target === 'object' ? target : {};
    const kind = ['layer', 'region', 'photo', 'document', 'annotation', 'comment'].includes(src.kind) ? src.kind : 'region';
    const out = { kind };
    if (src.id != null) out.id = String(src.id);
    if (src.documentId != null) out.documentId = String(src.documentId);
    if (src.layerId != null) out.layerId = String(src.layerId);
    if (src.photoId != null) out.photoId = String(src.photoId);
    if (src.name != null) out.name = String(src.name).slice(0, 256);
    if (src.text != null) out.text = String(src.text).slice(0, 4000);
    if (src.source != null) out.source = String(src.source).slice(0, 256);
    const bounds = normalizeBounds(src.bounds || src.bbox);
    if (bounds) out.bounds = bounds;
    if (Array.isArray(src.paths)) out.paths = clone(src.paths).slice(0, 256);
    if (Array.isArray(src.photoIds)) out.photoIds = src.photoIds.map(String).slice(0, 2000);
    if (src.mask != null) out.mask = String(src.mask);
    if (src.metadata && typeof src.metadata === 'object') out.metadata = clone(src.metadata);
    return out;
  }

  function normalizeSelection(selection) {
    const src = selection && typeof selection === 'object' ? selection : {};
    const target = normalizeTarget(Object.assign({ kind: src.kind || 'region' }, src));
    if (src.kind === 'photos' || src.kind === 'photo-set') target.kind = 'photo';
    if (Array.isArray(src.photoIds)) target.photoIds = src.photoIds.map(String).slice(0, 2000);
    return target;
  }

  function createAgentBridge(options) {
    const host = options || {};
    const state = {
      documentId: host.documentId == null ? null : String(host.documentId),
      document: host.document ? clone(host.document) : null,
      selection: null,
      photos: [],
      comments: [],
      nextCommentId: 1,
      latestResult: null,
      revision: 0
    };
    const listeners = new Set();

    function emit(type, payload) {
      const event = { type, at: new Date().toISOString(), payload: clone(payload) };
      for (const listener of Array.from(listeners)) {
        try { listener(event); } catch (_) { /* one listener must not break routing */ }
      }
      return event;
    }

    function subscribe(listener) {
      if (typeof listener !== 'function') throw new Error('subscribe 需要函数。');
      listeners.add(listener);
      return () => listeners.delete(listener);
    }

    function setDocument(document, documentId) {
      state.document = document ? clone(document) : null;
      state.documentId = documentId != null ? String(documentId) : (document && document.id != null ? String(document.id) : state.documentId);
      state.revision++;
      return snapshot();
    }

    function captureDocumentSelection(document, selection) {
      const doc = document || state.document || {};
      const sel = selection || doc.selection || {};
      const activeLayer = (doc.layers || []).find((layer) => layer.id === doc.activeLayerId) || null;
      const target = normalizeSelection(Object.assign({}, sel, {
        kind: sel.kind || 'region',
        documentId: doc.id != null ? doc.id : state.documentId,
        layerId: sel.layerId != null ? sel.layerId : activeLayer && activeLayer.id,
        bounds: sel.bounds || sel.bbox || (sel.x != null ? { x: sel.x, y: sel.y, w: sel.w, h: sel.h } : null),
        name: sel.name || activeLayer && activeLayer.name
      }));
      state.document = clone(doc);
      state.documentId = doc.id != null ? String(doc.id) : state.documentId;
      state.selection = target;
      state.revision++;
      emit('selection', target);
      return clone(target);
    }

    function setSelection(selection) {
      state.selection = selection ? normalizeSelection(selection) : null;
      state.revision++;
      emit('selection', state.selection);
      return clone(state.selection);
    }

    function setPhotos(photos) {
      state.photos = (Array.isArray(photos) ? photos : []).map((photo) => ({
        id: String(photo.id),
        name: photo.name == null ? String(photo.id) : String(photo.name),
        path: photo.path || null,
        width: photo.width || null,
        height: photo.height || null,
        decision: photo.decision || null,
        score: photo.total != null ? Number(photo.total) : null,
        metadata: photo.metadata ? clone(photo.metadata) : {}
      })).slice(0, 2000);
      state.revision++;
      emit('photos', state.photos);
      return clone(state.photos);
    }

    function setPhotoSelection(photoIds, options) {
      const opts = options || {};
      const wanted = new Set((Array.isArray(photoIds) ? photoIds : []).map(String));
      const selected = state.photos.filter((photo) => wanted.has(photo.id));
      state.selection = normalizeSelection({
        kind: 'photo',
        id: 'photo-selection',
        photoIds: selected.map((photo) => photo.id),
        name: opts.name || (selected.length + ' 张照片'),
        source: 'selection-v2',
        metadata: opts.metadata || {}
      });
      state.revision++;
      emit('selection', state.selection);
      return clone(state.selection);
    }

    function getContext() {
      return {
        documentId: state.documentId,
        document: clone(state.document),
        selection: clone(state.selection),
        photos: clone(state.photos),
        comments: clone(state.comments),
        revision: state.revision
      };
    }

    function toAgentPayload(extra) {
      const ctx = getContext();
      const selection = ctx.selection;
      return {
        schema: 'photostudio.selection-context/v1',
        documentId: ctx.documentId,
        document: ctx.document ? {
          id: ctx.document.id,
          name: ctx.document.name,
          width: ctx.document.width,
          height: ctx.document.height,
          activeLayerId: ctx.document.activeLayerId,
          selection: ctx.document.selection || null
        } : null,
        selection,
        selectedPhotos: selection && Array.isArray(selection.photoIds)
          ? ctx.photos.filter((photo) => selection.photoIds.includes(photo.id))
          : [],
        comments: clone(state.comments.filter((comment) => !comment.resolved)),
        instructions: [
          '先理解 selection，不要修改未选中区域。',
          '修改前保存快照，修改后检查 diff；失败时回滚。',
          '结果需返回 targets、summary 和可选 snapshotId。'
        ],
        extra: extra && typeof extra === 'object' ? clone(extra) : {}
      };
    }

    function normalizeAgentResult(result) {
      const src = result && typeof result === 'object' ? result : {};
      const targets = (Array.isArray(src.targets) ? src.targets : src.target ? [src.target] : []).map(normalizeTarget);
      const highlights = (Array.isArray(src.highlights) ? src.highlights : []).map((highlight) => {
        const normalized = normalizeTarget(highlight);
        normalized.label = highlight && highlight.label != null ? String(highlight.label).slice(0, 256) : '';
        normalized.color = highlight && highlight.color != null ? String(highlight.color).slice(0, 32) : null;
        normalized.confidence = highlight && highlight.confidence != null ? clamp(highlight.confidence, 0, 1) : null;
        return normalized;
      });
      return {
        id: src.id != null ? String(src.id) : 'agent_' + Date.now().toString(36),
        summary: src.summary == null ? (src.message || '') : String(src.summary),
        targets,
        highlights,
        reply: src.reply == null ? null : String(src.reply),
        commentId: src.commentId == null ? null : String(src.commentId),
        snapshotId: src.snapshotId == null ? null : String(src.snapshotId),
        undoToken: src.undoToken == null ? null : String(src.undoToken),
        artifacts: Array.isArray(src.artifacts) ? clone(src.artifacts) : [],
        metadata: src.metadata && typeof src.metadata === 'object' ? clone(src.metadata) : {}
      };
    }

    async function routeHighlight(highlights, focus) {
      if (!highlights.length) return [];
      if (typeof host.highlight === 'function') {
        const result = await host.highlight(clone(highlights));
        return Array.isArray(result) ? result : highlights;
      }
      if (typeof focus === 'function') await focus(clone(highlights));
      return highlights;
    }

    async function applyAgentResult(result, options) {
      const opts = options || {};
      const normalized = normalizeAgentResult(result);
      state.latestResult = normalized;
      state.revision++;
      if (normalized.commentId) {
        const comment = state.comments.find((item) => item.id === normalized.commentId);
        if (comment) {
          comment.replies.push({
            id: 'reply_' + comment.replies.length + 1,
            author: 'agent',
            body: normalized.reply || normalized.summary,
            at: new Date().toISOString(),
            resultId: normalized.id
          });
          comment.status = 'answered';
          comment.updatedAt = new Date().toISOString();
        }
      }
      const focused = await routeHighlight(normalized.highlights, opts.focus);
      emit('agent-result', { result: normalized, focused });
      return { result: normalized, focused };
    }

    function addComment(input) {
      const src = input && typeof input === 'object' ? input : {};
      const body = String(src.body || src.text || '').trim();
      if (!body) throw new Error('评论内容不能为空。');
      const target = normalizeTarget(src.target || state.selection);
      const comment = {
        id: 'comment_' + (state.nextCommentId++),
        body: body.slice(0, 4000),
        author: String(src.author || 'user').slice(0, 128),
        target,
        status: 'open',
        resolved: false,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
        replies: []
      };
      state.comments.push(comment);
      state.revision++;
      emit('comment', comment);
      return clone(comment);
    }

    function addReply(commentId, body, author) {
      const comment = state.comments.find((item) => item.id === String(commentId));
      if (!comment) throw new Error('评论不存在：' + commentId);
      const text = String(body || '').trim();
      if (!text) throw new Error('回复内容不能为空。');
      const reply = {
        id: 'reply_' + (comment.replies.length + 1),
        author: String(author || 'user').slice(0, 128),
        body: text.slice(0, 4000),
        at: new Date().toISOString()
      };
      comment.replies.push(reply);
      comment.status = 'open';
      comment.updatedAt = reply.at;
      state.revision++;
      emit('comment-reply', { comment, reply });
      return clone(reply);
    }

    function resolveComment(commentId) {
      const comment = state.comments.find((item) => item.id === String(commentId));
      if (!comment) throw new Error('评论不存在：' + commentId);
      comment.resolved = true;
      comment.status = 'resolved';
      comment.updatedAt = new Date().toISOString();
      state.revision++;
      emit('comment-resolved', comment);
      return clone(comment);
    }

    function createEditRequest(commentId, instructions) {
      const comment = state.comments.find((item) => item.id === String(commentId));
      if (!comment) throw new Error('评论不存在：' + commentId);
      const request = {
        schema: 'photostudio.edit-request/v1',
        id: 'edit_' + state.revision + '_' + comment.id,
        createdAt: new Date().toISOString(),
        commentId: comment.id,
        instructions: String(instructions || comment.body).slice(0, 4000),
        target: clone(comment.target),
        context: toAgentPayload({ comment: clone(comment) })
      };
      emit('edit-request', request);
      return request;
    }

    async function sharedUndo() {
      if (typeof host.undo !== 'function') return { ok: false, error: '宿主未提供 undo。' };
      const result = await host.undo();
      emit('undo', result);
      return result;
    }

    async function sharedRedo() {
      if (typeof host.redo !== 'function') return { ok: false, error: '宿主未提供 redo。' };
      const result = await host.redo();
      emit('redo', result);
      return result;
    }

    async function createSnapshot(name) {
      if (typeof host.snapshot !== 'function') return { ok: false, error: '宿主未提供 snapshot。' };
      const result = await host.snapshot(name || 'Agent 修改前');
      emit('snapshot', result);
      return result;
    }

    async function restoreSnapshot(snapshotId) {
      if (typeof host.restore !== 'function') return { ok: false, error: '宿主未提供 restore。' };
      const result = await host.restore(snapshotId);
      emit('restore', { snapshotId, result });
      return result;
    }

    function snapshot() {
      return clone({
        version: VERSION,
        documentId: state.documentId,
        document: state.document,
        selection: state.selection,
        photos: state.photos,
        comments: state.comments,
        latestResult: state.latestResult,
        revision: state.revision
      });
    }

    function restore(data) {
      const src = data && typeof data === 'object' ? data : {};
      state.documentId = src.documentId == null ? null : String(src.documentId);
      state.document = src.document ? clone(src.document) : null;
      state.selection = src.selection ? normalizeSelection(src.selection) : null;
      state.photos = Array.isArray(src.photos) ? clone(src.photos) : [];
      state.comments = Array.isArray(src.comments) ? clone(src.comments) : [];
      state.latestResult = src.latestResult ? clone(src.latestResult) : null;
      state.nextCommentId = Math.max(1, state.comments.reduce((max, item) => {
        const match = String(item.id || '').match(/(\d+)$/);
        return Math.max(max, match ? Number(match[1]) : 0);
      }, 0) + 1);
      state.revision = Number(src.revision) || 0;
      emit('restored', snapshot());
      return snapshot();
    }

    return {
      VERSION,
      subscribe,
      setDocument,
      captureDocumentSelection,
      setSelection,
      setPhotos,
      setPhotoSelection,
      getContext,
      toAgentPayload,
      applyAgentResult,
      addComment,
      addReply,
      resolveComment,
      createEditRequest,
      sharedUndo,
      sharedRedo,
      createSnapshot,
      restoreSnapshot,
      snapshot,
      restore
    };
  }

  return {
    VERSION,
    normalizeTarget,
    normalizeSelection,
    createAgentBridge
  };
});
