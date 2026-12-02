import { useState } from "react";
import { Icon } from "./Icons";
import { CONVERSATIONS, WORKSPACE_FILES, WORKSPACE_TREE } from "../content/showcase";

/**
 * The hero visual: the Latex workspace, drawn as an HTML/CSS interface.
 *
 * WHY THIS IS A DRAWING AND NOT A SCREENSHOT
 * Genuine captures of the app do exist in this repository (`.freebuff/verify/`),
 * and this composition follows their real vocabulary — the sidebar's `New chat`
 * row and `Recents` list (a title plus the app's own `timeAgo` wording: `just
 * now` / `2h ago` / `1d ago`), the workspace file tree, the selected model and the
 * `Thinking` badge the app shows for a model that can reason,
 * the `Main`/`Chat` switch, the `Finished · N steps` summary, `VERIFIED` chips, the
 * `Agent changed N files` panel with `MODIFIED`/`ADDED` rows and `+n −n` counts,
 * the expanded diff, and the exit status of the build. Two things decided against
 * publishing a capture: at hero width (≈640 px) a 2560-px window shot scales its
 * text to roughly 6 px, which is exactly the "tiny unreadable text" this page is
 * supposed to avoid; and the available captures contain development-only data
 * (test workspaces, `stub` models, version 1.1.0), so showing one as the product
 * would misrepresent what a visitor installs.
 *
 * WHAT IS INTERACTIVE, AND WHAT IS NOT
 * Clicking a conversation swaps the request, the reasoning line, the activity,
 * the changed files, the diff, the command and the completion line together.
 * Clicking a file in the tree opens that file in the preview below. The two
 * selections are held separately on purpose: reading a file must not throw away
 * the session you were looking at, and switching sessions must not close the file
 * you were reading. That is all the interaction does — it changes which example
 * is shown. Nothing here runs a command, reads a file or touches a workspace, and
 * the caption under the window says so.
 *
 * All examples come from `content/showcase.ts`. File names, diff lines, step
 * counts and build output are illustrative, and the totals in the files header
 * are summed from the rows rather than typed in beside them.
 */
export function Showcase() {
  const [conversationId, setConversationId] = useState(CONVERSATIONS[0]!.id);
  const [fileId, setFileId] = useState(WORKSPACE_FILES[0]!.id);

  // Both lookups fall back to the first entry, so a future renamed id can only
  // ever show the default example — never an empty window.
  const conversation = CONVERSATIONS.find((c) => c.id === conversationId) ?? CONVERSATIONS[0]!;
  const file = WORKSPACE_FILES.find((f) => f.id === fileId) ?? WORKSPACE_FILES[0]!;
  const steps = conversation.steps.length;
  const totals = conversation.files.reduce(
    (sum, changed) => ({ add: sum.add + changed.add, del: sum.del + changed.del }),
    { add: 0, del: 0 }
  );

  return (
    <div className="showcase">
      <div className="app" role="group" aria-label="Latex workspace interface illustration">
        <div className="app__bar">
          <span className="app__dots" aria-hidden="true">
            <i />
            <i />
            <i />
          </span>
          <span className="app__title">latex — my-project</span>
          <span className="app__model">
            <span className="app__model-dot" aria-hidden="true" />
            <span className="app__model-name">Claude Opus 4.8</span>
            <span className="app__model-caret" aria-hidden="true">
              <Icon name="chevron-down" size={12} />
            </span>
          </span>
        </div>

        <div className="app__body">
          <aside className="app__rail">
            <p className="app__rail-action" aria-hidden="true">
              <Icon name="plus" size={13} />
              <span className="app__rail-action-label">New chat</span>
            </p>

            {/* The app's sidebar is led by its conversations: each row is a title
                and how long ago it was touched, with the open one marked. These
                are real buttons — pressing one swaps the example session — and
                the selected row carries `aria-current` for assistive tech. */}
            <p className="app__rail-title" id="showcase-recents">
              Recents
            </p>
            <div className="app__chats" role="group" aria-labelledby="showcase-recents">
              {CONVERSATIONS.map((session) => {
                const selected = session.id === conversation.id;
                return (
                  <button
                    key={session.id}
                    type="button"
                    className="app__chat"
                    data-active={selected ? "true" : undefined}
                    aria-current={selected ? "true" : undefined}
                    aria-controls="showcase-session"
                    onClick={() => setConversationId(session.id)}
                  >
                    <Icon name="agent" size={13} />
                    <span className="app__chat-text">
                      <span className="app__chat-title">{session.title}</span>
                      <span className="app__chat-time">{session.time}</span>
                    </span>
                  </button>
                );
              })}
            </div>

            <p className="app__rail-title" id="showcase-workspace">
              Workspace
            </p>
            {/* Folders are labels; files are buttons that open the preview. Each
                label sits in its own element so a long file name can be truncated
                with an ellipsis in a narrow rail, the way a real file tree does —
                as bare text in the row it could only overflow. */}
            <div className="app__tree" role="group" aria-labelledby="showcase-workspace">
              {WORKSPACE_TREE.map((row) => {
                if (!row.fileId) {
                  return (
                    <span key={row.id} data-depth={row.depth === 0 ? undefined : String(row.depth)}>
                      <em aria-hidden="true" />
                      <span className="app__tree-name">{row.name}</span>
                    </span>
                  );
                }

                const selected = row.fileId === file.id;
                return (
                  <button
                    key={row.id}
                    type="button"
                    className="app__tree-row"
                    data-depth={row.depth === 0 ? undefined : String(row.depth)}
                    data-active={selected ? "true" : undefined}
                    aria-pressed={selected}
                    aria-controls="showcase-preview"
                    onClick={() => setFileId(row.fileId!)}
                  >
                    <em aria-hidden="true" />
                    <span className="app__tree-name">{row.name}</span>
                  </button>
                );
              })}
            </div>
          </aside>

          <div className="app__panel">
            <div className="app__toprow">
              <span className="app__tab">my-project</span>
              <span className="app__switch">
                <span className="app__mode">Main</span>
                <span>Chat</span>
              </span>
              <span className="app__conn">
                <i aria-hidden="true" />
                Connected
              </span>
            </div>

            {/* The session is keyed on the conversation id so React remounts it
                and the short fade in the stylesheet replays — one animated
                wrapper instead of animating every block on its own. */}
            <div className="app__session" id="showcase-session" key={conversation.id}>
              <div className="app__msg">
                <p className="app__who">
                  You
                  <span className="app__time">{conversation.clock}</span>
                </p>
                <p className="app__task">{conversation.request}</p>
              </div>

              <p className="app__agent">
                Latex
                <span className="app__agent-model">Claude Opus 4.8</span>
                {/* The app labels a model that can reason with this exact word. */}
                <b className="app__thinking-badge">
                  <Icon name="brain" size={12} />
                  Thinking
                </b>
                <span className="app__finished">
                  <Icon name="check" size={12} />
                  Finished · {steps} steps
                </span>
                <span className="app__time">{conversation.duration}</span>
              </p>

              <div className="app__block">
                <p className="app__block-head">
                  <span>Thinking</span>
                  <Icon name="loader" size={12} />
                </p>
                <p className="app__thinking">{conversation.thinking}</p>
              </div>

              <div className="app__block">
                <p className="app__block-head">
                  <span>Agent activity</span>
                  <span className="app__count">{steps} steps</span>
                </p>
                <div className="app__steps">
                  {conversation.steps.map((step, index) => (
                    <p className="app__step" key={`${conversation.id}-${index}`}>
                      <Icon name="check" size={13} />
                      <span>
                        {step.label}
                        {step.chip ? (
                          <>
                            {" "}
                            <code>{step.chip}</code>
                          </>
                        ) : null}
                        {step.stat ? (
                          <>
                            {" "}
                            <b className="app__step-stat">{step.stat}</b>
                          </>
                        ) : null}
                        {step.verified ? (
                          <>
                            {" "}
                            <b className="app__verified">verified</b>
                          </>
                        ) : null}
                      </span>
                    </p>
                  ))}
                </div>
              </div>

              <div className="app__files">
                <p className="app__files-head">
                  <span>Agent changed {conversation.files.length} files</span>
                  <span className="app__files-counts">
                    <b data-kind="add">+{totals.add}</b>
                    <b data-kind="del">−{totals.del}</b>
                  </span>
                  <span className="app__review">Review</span>
                </p>
                <div className="app__files-list">
                  {conversation.files.map((changed) => (
                    <p className="app__file" key={changed.name}>
                      <span className="app__file-kind" data-kind={changed.kind === "added" ? "added" : undefined}>
                        {changed.kind}
                      </span>
                      <span className="app__file-name">{changed.name}</span>
                      <span className="app__file-stats">
                        <b data-kind="add">+{changed.add}</b>
                        <b data-kind="del">−{changed.del}</b>
                      </span>
                    </p>
                  ))}
                </div>

                <pre className="app__code" aria-hidden="true">
                  {conversation.diff.map((diffLine, index) => (
                    <span className="app__code-line" data-kind={diffLine.kind} key={`${conversation.id}-diff-${index}`}>
                      <i>{diffLine.marker}</i>
                      <span>{diffLine.text}</span>
                    </span>
                  ))}
                </pre>
              </div>

              <div className="app__block">
                <p className="app__block-head">
                  <span>Terminal</span>
                  <span className="app__exit">exit 0</span>
                </p>
                <p className="app__term-line">$ {conversation.terminal.command}</p>
                <p className="app__term-line" data-ok="true">
                  {conversation.terminal.result}
                </p>
              </div>

              <p className="app__done">
                <Icon name="check" size={14} />
                {conversation.done}
              </p>
            </div>

            {/* The workspace tree's selection, outside the keyed session: the
                file you are reading stays open while the conversation changes,
                and the session's fade does not replay when only the file does.
                Keyed on the file id so its own short fade replays on a click. */}
            <div className="app__block app__preview" id="showcase-preview">
              <p className="app__block-head">
                <span>File preview</span>
                <span className="app__preview-meta">
                  <b className="app__preview-name">{file.name}</b>
                  <b className="app__preview-kind" data-kind={file.state}>
                    {file.state}
                  </b>
                </span>
              </p>
              <pre className="app__code app__preview-code" aria-hidden="true" key={file.id}>
                {file.lines.map((fileLine, index) => (
                  <span className="app__code-line" data-kind={fileLine.kind} key={`${file.id}-${index}`}>
                    <i>{fileLine.marker}</i>
                    <span>{fileLine.text}</span>
                  </span>
                ))}
              </pre>
            </div>

            <p className="app__composer">
              <span>Ask Latex anything…</span>
              <span className="app__send" aria-hidden="true">
                <Icon name="arrow-right" size={14} />
              </span>
            </p>
          </div>
        </div>
      </div>

      {/* One polite announcement for both selections: a keyboard or screen-reader
          visitor hears what the illustration now shows, without the code blocks
          being read out line by line. */}
      <p className="sr-only" aria-live="polite">
        {conversation.title}: {steps} steps, {conversation.files.length} files changed. Previewing {file.path}.
      </p>

      <p className="showcase__caption">
        Interface concept — the Latex workspace drawn for this page, not a screenshot. Click a conversation or a file
        to change the example; nothing here runs on your computer. Names, diffs and build output are illustrative.
      </p>
    </div>
  );
}
