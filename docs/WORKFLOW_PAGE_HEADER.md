# Workflow Page Header & Action Hierarchy

All primary SorobanPay workflow pages (`/subscribe`, `/history`, `/merchant`) use `WorkflowPageHeader` (`frontend/src/components/WorkflowPageHeader.tsx`) to maintain a predictable layout across desktop and mobile viewports:

- **Back navigation**: `← Home` link at the top left (configurable via `backHref` / `backLabel`).
- **Heading hierarchy**: Single `<h1>` (`text-2xl sm:text-3xl font-extrabold tracking-tight text-white`) paired with a concise muted subtitle.
- **Primary action & network badge**: Right-aligned on desktop (`sm:flex-row sm:justify-between`) and stacked cleanly on mobile (`flex-col`).
