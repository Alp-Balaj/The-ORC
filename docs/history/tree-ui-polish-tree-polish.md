# Tree UI polish (tree-polish lead)

Mobbin references: n8n, Attio run view, incident.io catalog graph (title + status badge nodes, thin rounded links, labelled counts).

- Coordinator idle/done with working/waiting/starting direct leads shows "waiting on leads" (waiting colours). Display-only in MissionTree.tsx; data-status unchanged.
- Names: prefix shared with siblings (cut at a dash, >=3 chars left) dropped; duplicates keep full names; else middle ellipsis. Full name in `title`. Cards 148px wide, rows 148px.
- Tokens on every card/row; faint "—" when 0.
- Counters count direct children: "N/M leads done" (coordinator), "N/M workers done" (lead); bar scaled to same total with an unstarted track.
- Edges 1px, rounded; message dashes 3 3 (app.css, src/shared/tree-layout.ts).
- Replay: new scenario step with waiting coordinator, similar-named siblings, no-token lead. Screenshots 21/22 in the out dir.
- Not visually checked: middle-ellipsis card (off-screen in the shots).
