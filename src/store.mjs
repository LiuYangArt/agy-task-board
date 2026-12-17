import fs from 'node:fs';
import path from 'node:path';

function normalizeFsPath(p) {
  if (!p) return '';
  return path.resolve(String(p));
}

function pathKey(p) {
  const norm = normalizeFsPath(p);
  return process.platform === 'win32' ? norm.toLowerCase() : norm;
}

export class BoardStateStore {
  constructor(dataDir) {
    this.dataDir = dataDir;
    this.statePath = path.join(dataDir, 'state.json');
    this.state = this._load();
  }

  _defaultState() {
    return {
      version: 1,
      activeBoardPath: '',
      recentBoards: [], // [{ boardPath, workspaceRoot, label, lastOpenedAt }]
      workspacePrefs: {}, // { [rootKey]: { relPath: '.agents/TASKS.md' } }
      uiPrefs: {
        viewMode: 'auto', // 'auto' | 'kanban' | 'list'
        hideDone: false,
      },
    };
  }

  _load() {
    try {
      if (fs.existsSync(this.statePath)) {
        const parsed = JSON.parse(fs.readFileSync(this.statePath, 'utf8'));
        return {
          ...this._defaultState(),
          ...parsed,
          uiPrefs: { ...this._defaultState().uiPrefs, ...(parsed.uiPrefs || {}) },
        };
      }
    } catch {
      // fall through to default
    }
    return this._defaultState();
  }

  _save() {
    try {
      fs.mkdirSync(this.dataDir, { recursive: true });
      const tmp = `${this.statePath}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(this.state, null, 2), 'utf8');
      fs.renameSync(tmp, this.statePath);
    } catch {
      try {
        fs.writeFileSync(this.statePath, JSON.stringify(this.state, null, 2), 'utf8');
      } catch {
        // ignore
      }
    }
  }

  getActiveBoardPath() {
    return this.state.activeBoardPath || '';
  }

  setActiveBoardPath(boardPath, { workspaceRoot = '', label = '' } = {}) {
    const norm = normalizeFsPath(boardPath);
    this.state.activeBoardPath = norm;
    const key = pathKey(norm);
    const existingIdx = this.state.recentBoards.findIndex((b) => pathKey(b.boardPath) === key);
    const entry = {
      boardPath: norm,
      workspaceRoot: workspaceRoot ? normalizeFsPath(workspaceRoot) : '',
      label: label || path.basename(workspaceRoot || path.dirname(norm)),
      lastOpenedAt: new Date().toISOString(),
    };
    if (existingIdx !== -1) {
      this.state.recentBoards.splice(existingIdx, 1);
    }
    this.state.recentBoards.unshift(entry);
    if (this.state.recentBoards.length > 20) {
      this.state.recentBoards.length = 20;
    }

    if (workspaceRoot) {
      const rel = path.relative(workspaceRoot, norm).replace(/\\/g, '/');
      if (rel && !rel.startsWith('..') && !path.isAbsolute(rel)) {
        this.state.workspacePrefs[pathKey(workspaceRoot)] = { relPath: rel };
      }
    }

    this._save();
    return norm;
  }

  removeRecentBoard(boardPath) {
    const key = pathKey(boardPath);
    this.state.recentBoards = this.state.recentBoards.filter((b) => pathKey(b.boardPath) !== key);
    if (pathKey(this.state.activeBoardPath) === key) {
      this.state.activeBoardPath = this.state.recentBoards[0]?.boardPath || '';
    }
    this._save();
  }

  getRecentBoards() {
    return [...this.state.recentBoards];
  }

  getWorkspaceRelPath(workspaceRoot) {
    return this.state.workspacePrefs[pathKey(workspaceRoot)]?.relPath || '';
  }

  getUiPrefs() {
    return { ...this.state.uiPrefs };
  }

  updateUiPrefs(patch) {
    this.state.uiPrefs = { ...this.state.uiPrefs, ...(patch || {}) };
    this._save();
    return this.getUiPrefs();
  }
}
