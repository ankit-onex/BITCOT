interface Props {
  theme: 'light' | 'dark';
  onToggleTheme: () => void;
  onNew: () => void;
  onRefresh: () => void;
  refreshing: boolean;
}

export function Header({ theme, onToggleTheme, onNew, onRefresh, refreshing }: Props) {
  return (
    <header className="header">
      <div className="brand">
        <div className="logo" aria-hidden>◆</div>
        <div>
          <h1>TaskFlow</h1>
          <p className="subtitle">GraphQL · API Gateway · Lambda · Fargate · RDS</p>
        </div>
      </div>
      <div className="header-actions">
        <button className="btn ghost icon" onClick={onRefresh} title="Refresh (R)" aria-label="Refresh">
          <span className={refreshing ? 'spin' : ''}>↻</span>
        </button>
        <button className="btn ghost icon" onClick={onToggleTheme} title="Toggle theme" aria-label="Toggle theme">
          {theme === 'dark' ? '☀' : '☾'}
        </button>
        <button className="btn primary" onClick={onNew} title="New task (N)">
          + New task <kbd>N</kbd>
        </button>
      </div>
    </header>
  );
}
