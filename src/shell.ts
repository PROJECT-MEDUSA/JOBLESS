export const SHELL_HTML = /* html */ `
<div class="app">
  <header class="topbar">
    <div class="brand">
      <div class="brand-mark" aria-hidden="true">
        <svg viewBox="0 0 28 28" fill="none">
          <rect x="2" y="2" width="24" height="24" rx="4" fill="#0B0B0D" stroke="#3A3A40" stroke-width="1.4"/>
          <path d="M7 19.5 10.4 8.5h2.4l3.4 11" stroke="#F4F2ED" stroke-width="1.8" stroke-linecap="square"/>
          <rect x="15.5" y="15.5" width="6" height="6" rx="1" fill="#FF4D00"/>
        </svg>
      </div>
      <div class="brand-text">
        <span class="brand-name">PAPER TWIN</span>
        <span class="brand-sub">SKETCH · TWIN · EXCEL · CATALYST 2026</span>
      </div>
    </div>

    <ol class="steps" id="steps" aria-label="Workflow modes">
      <li data-step="capture"><button type="button" class="step-btn"><span class="step-n">01</span><span class="step-lbl">Capture</span></button></li>
      <li data-step="twin" class="active"><button type="button" class="step-btn"><span class="step-n">02</span><span class="step-lbl">Twin</span></button></li>
      <li data-step="shift"><button type="button" class="step-btn"><span class="step-n">03</span><span class="step-lbl">Shift &amp; What-If</span></button></li>
      <li data-step="export"><button type="button" class="step-btn"><span class="step-n">04</span><span class="step-lbl">Workbook</span></button></li>
    </ol>

    <div class="top-actions">
      <span class="offline-badge" id="offline-badge" hidden>OFFLINE · LOCAL</span>
      <button class="btn ghost judge-trigger" id="btn-judge" type="button" title="Judge mode: read the judge card, build the twin, merge the shift log (J)">
        <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" aria-hidden="true"><path d="M5 12.5 10 17 19 7"/></svg>
        Judge mode <kbd>J</kbd>
      </button>
      <button class="btn ghost story-trigger" id="btn-story" type="button" title="Guided 5-beat story demo">
        <svg width="11" height="11" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M8 5v14l11-7z"/></svg>
        Demo
      </button>
      <button class="btn icon" id="btn-help" type="button" aria-label="Help and shortcuts" title="Help (?)">?</button>
      <button class="btn ghost" id="btn-install" type="button" hidden title="Install Paper Twin as an offline app">Install app</button>
      <button class="btn primary" id="btn-export" type="button" title="Export formula-driven workbook (E)">
        <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M12 3v12m0 0-4-4m4 4 4-4M4 19h16"/></svg>
        Export .xlsx <kbd>E</kbd>
      </button>
    </div>
  </header>

  <main class="studio drawer-collapsed" data-mode="twin">
    <!-- ============================================================ 01 CAPTURE -->
    <section class="mode-stage stage-capture" id="stage-capture" data-stage="capture" aria-label="Shift loss check" hidden>
      <div class="stage-container">
        <div class="stage-head">
          <div>
            <div class="eyebrow">01 · PAPER IN, DECISION OUT</div>
            <h2>Shift loss check</h2>
          </div>
          <div class="cap-tabs" role="tablist" aria-label="Capture mode">
            <button type="button" class="cap-tab active" data-cap-tab="detective" role="tab" aria-selected="true">Shift loss check</button>
            <button type="button" class="cap-tab" data-cap-tab="sketch" role="tab" aria-selected="false">Floor sketch → 3D twin</button>
          </div>
          <button class="btn ghost" id="cap-back" type="button">Return to 3D Twin</button>
        </div>

        <div class="cap-panel" data-cap-panel="detective">
          <section class="detective-wrap" id="detective-wrap" aria-label="Shift Loss Detective">
            <div id="detective-root"></div>
          </section>
        </div>

        <div class="cap-panel" data-cap-panel="sketch" hidden>
        <div class="cap-theatre">
          <div class="cap-bay">
            <div class="cap-bezel">
              <div class="cap-bezel-head">
                <span>SCANNER · 4-CORNER RECTIFY · OFFLINE</span>
                <span class="cap-bezel-meta">16×10 · 16×16 SAMPLE</span>
              </div>
              <div class="cap-canvas-wrap">
                <canvas id="cap-canvas" width="960" height="600" aria-label="Sketch photo with draggable frame corners"></canvas>
                <div class="capture-loading" id="cap-loading" hidden>READING PIXELS…</div>
                <div class="cap-scan" id="cap-scan" hidden aria-hidden="true">
                  <div class="cap-scan-line" id="cap-scan-line"></div>
                </div>
                <div class="cap-scan-status" id="cap-scan-status">ACQUIRE · 4 CORNERS LOCKED</div>
                <div class="cap-lock" id="cap-lock" hidden>FRAME LOCKED · 16×16</div>
              </div>
            </div>

            <div class="capture-sources">
              <button class="chip active" type="button" data-src="pet">PET sketch</button>
              <button class="chip" type="button" data-src="cold">Cold chain</button>
              <button class="chip" type="button" data-src="campus">Campus</button>
              <button class="chip" type="button" id="cap-upload-chip">Upload photo</button>
              <input type="file" id="cap-file" accept="image/*" hidden>
              <button class="chip" type="button" id="cap-camera-chip">Use camera</button>
            </div>

            <p class="capture-tip"><b>Drag the four corner reticles</b> onto the black border of the printed card. Rectification and classification run 100% offline on this device.</p>
          </div>

          <aside class="capture-analysis cap-analysis panel">
            <div class="panel-head">
              <h3>Live 16×16 Read</h3>
              <span class="meta">320×320 RECTIFY</span>
            </div>

            <div class="preview-block">
              <div class="preview-box">
                <canvas id="cap-preview" width="320" height="320" aria-label="Live 16 by 16 rectified floor preview"></canvas>
              </div>
              <div class="cap-stats">
                <div class="stat-row"><span class="sw sw-red"></span>Bottleneck cells<b id="cap-red">0</b></div>
                <div class="stat-row"><span class="sw sw-cool"></span>Machine cells<b id="cap-cool">0</b></div>
                <div class="stat-row"><span class="sw sw-wall"></span>Wall cells<b id="cap-wall">0</b></div>
                <div class="stat-row"><span class="sw sw-floor"></span>Floor cells<b id="cap-floor">0</b></div>
                <div class="stat-row total">Machines found<b id="cap-seeds">0</b></div>
                <div class="conf">
                  <div class="stat-row">Confidence<b id="cap-conf">—</b></div>
                  <div class="track"><div class="fill" id="cap-conf-fill" style="width:0%"></div></div>
                </div>
              </div>
            </div>

            <div class="cap-review" id="cap-review"></div>

            <div class="cap-honesty" id="cap-honesty">
              <span class="cap-honesty-text" id="cap-honesty-text">Per-cell confidence flags pencil and shadow cells — fix any misread cell in Paint 16×16.</span>
              <span class="cap-corrected" id="cap-corrected">0 corrected</span>
            </div>

            <div class="ai-capture-note" id="ai-sketch-note" hidden>
              <span id="ai-sketch-note-text"></span>
              <button class="btn small ghost" id="ai-grid-accept" type="button" hidden>Use AI grid</button>
            </div>

            <div class="cap-warn" id="cap-warn"></div>

            <div class="field">
              <label for="cap-title">Twin title</label>
              <input class="cap-title-input" id="cap-title" type="text" maxlength="80" value="Sunsari PET Line (captured)" autocomplete="off">
            </div>

            <div class="cap-actions">
              <button class="btn primary wide-btn" id="cap-build" type="button">Build twin</button>
            </div>

            <div class="cap-steps">
              <span><b>01</b> Corner reticles snap to the card frame; drag to fine-tune.</span>
              <span><b>02</b> Rectified to 320×320, sampled cell-by-cell for ink density &amp; hue.</span>
              <span><b>03</b> Blobs split into ≤4-cell machines; isolated rooms open cleanly for the rail.</span>
            </div>
          </aside>
        </div>
        </div>
      </div>
    </section>

    <!-- ============================================================ 02 TWIN -->
    <section class="mode-stage stage-twin is-active" id="stage-twin" data-stage="twin" aria-label="3D Digital Twin">
      <div class="twin-top-dock">
        <div class="twin-overlay-tl">
          <div class="tl-titles">
            <div class="hero-eyebrow">
              <span id="hero-source">SAMPLE PLANT</span>
              <span class="sep">·</span>
              <span id="hero-chips">—</span>
            </div>
            <h1 id="hero-title">Paper Twin</h1>
          </div>
          <div class="preset-row" id="presets"></div>
          <button class="btn ghost small" id="btn-capture" type="button" title="Open sketch capture (C)">Capture <kbd>C</kbd></button>
          <div class="hud-burn-badge" id="hud-total-burn" title="Total active factory burn rate">
            <span class="hb-lbl">PLANT BURN</span>
            <b class="hb-val" id="hud-burn-val">NPR 0/hr</b>
          </div>
        </div>

        <div class="twin-overlay-tr">
          <div class="seg" id="lens-seg" role="group" aria-label="Colour lens">
            <button type="button" data-lens="natural" class="lens-natural"><span class="dot"></span>Natural</button>
            <button type="button" data-lens="risk" class="lens-risk active"><span class="dot"></span>Risk</button>
            <button type="button" data-lens="burn" class="lens-burn"><span class="dot"></span>Burn</button>
          </div>
          <div class="seg view-seg" id="view-seg" role="group" aria-label="View mode">
            <button type="button" data-view="diorama" class="active" title="3D factory twin — drag to orbit, scroll to zoom">Diorama</button>
            <button type="button" data-view="walk" title="First-person walk along the rail">Walk</button>
          </div>
          <div class="toggles" role="group" aria-label="View toggles">
            <button type="button" class="toggle on" id="tog-rail" title="Show the rail (R)"><span class="led"></span>Rail</button>
            <button type="button" class="toggle on" id="tog-labels" title="Show machine labels"><span class="led"></span>Labels</button>
            <button type="button" class="toggle on" id="tog-follow" title="Follow the rail or walk free (F)"><span class="led"></span>Follow</button>
            <button type="button" class="toggle wipe-tog" id="tog-wipe" title="Before / after wipe — drag to compare the sketch photo with the twin (W)" hidden><span class="led"></span>Wipe</button>
            <button type="button" class="toggle" id="tog-explode" title="Exploded X-ray cutaway (X)" aria-pressed="false"><span class="led"></span>Explode</button>
            <button type="button" class="toggle" id="tog-ghost" title="Ghost overlay of the pre-fix layout (G)" aria-pressed="false"><span class="led"></span>Ghost</button>
          </div>
          <div class="shot-rail" role="group" aria-label="Camera shots">
            <button type="button" class="shot-btn active" data-shot="hero" title="Hero orbit (V cycles shots)" aria-label="Hero shot">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><circle cx="12" cy="12" r="2.4"/><path d="M3.5 12c2.1-3.6 5-5.4 8.5-5.4s6.4 1.8 8.5 5.4c-2.1 3.6-5 5.4-8.5 5.4S5.6 15.6 3.5 12z"/></svg>
            </button>
            <button type="button" class="shot-btn" data-shot="bottleneck" title="Bottleneck dolly" aria-label="Bottleneck shot">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><circle cx="12" cy="12" r="6.5"/><circle cx="12" cy="12" r="2" fill="currentColor" stroke="none"/><path d="M12 2.5v3M12 18.5v3M2.5 12h3M18.5 12h3"/></svg>
            </button>
            <button type="button" class="shot-btn" data-shot="cutaway" title="Exploded cutaway" aria-label="Cutaway shot">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><path d="M12 3 3.5 7.5 12 12l8.5-4.5L12 3z"/><path d="M3.5 12 12 16.5 20.5 12"/><path d="M3.5 16.5 12 21l8.5-4.5"/></svg>
            </button>
            <button type="button" class="shot-btn" data-shot="walk" title="Eye-level walk" aria-label="Walk shot">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><circle cx="12" cy="4.8" r="2"/><path d="M10.5 21l1.4-6.2-2.2-2.6 1.1-4.4h2.4l1.1 4.4-2.2 2.6L13.5 21"/></svg>
            </button>
          </div>
          <button type="button" class="btn small ghost stage-toggle" id="btn-stage" title="Stage mode: hide the chrome for a clean 3D view (P)" aria-pressed="false">Stage <kbd>P</kbd></button>
          <button type="button" class="btn drawer-toggle" id="btn-drawer" aria-expanded="false" aria-controls="twin-drawer">Inspect</button>
        </div>
      </div>

      <div class="twin-body">
        <div class="stage" id="stage">
          <canvas id="twin" aria-label="3D digital twin of the floor"></canvas>
          <div class="tw-labels" aria-hidden="true"></div>
          <div class="wipe" id="wipe" hidden>
            <img id="wipe-img" alt="Original sketch photo" draggable="false">
            <span class="wipe-tag wl">PAPER · SOURCE SKETCH</span>
            <span class="wipe-tag wr">TWIN · LIVE MODEL</span>
            <div class="wipe-handle" id="wipe-handle" role="slider" tabindex="0" aria-label="Drag to compare the sketch photo with the twin" aria-valuemin="4" aria-valuemax="96" aria-valuenow="50"><i>⇄</i></div>
          </div>
          <div class="stage-fallback" id="twin-fallback" hidden></div>
        </div>

        <aside class="twin-drawer" id="twin-drawer" aria-label="Studio inspector, 16x16 paint map, and DDA X-Ray">
          <div class="drawer-head">
            <span class="drawer-title">STUDIO INSPECTOR</span>
            <button type="button" class="btn small ghost" id="btn-drawer-close" aria-label="Close Studio panel">Close</button>
          </div>
          <div class="rtabs" id="rtabs" role="tablist" aria-label="Drawer tabs">
            <button class="rtab active" data-rtab="inspect" type="button" role="tab" aria-selected="true">Inspect</button>
            <button class="rtab" data-rtab="paint" type="button" role="tab" aria-selected="false">Paint 16×16</button>
            <button class="rtab" data-rtab="xray" type="button" role="tab" aria-selected="false">X-Ray Probe</button>
          </div>

          <div class="rtab-panels">
            <!-- Drawer Tab 1: Inspect -->
            <div class="rtab-panel active" data-rpanel="inspect" data-rtab-panel="inspect">
              <div class="totals" id="totals"></div>
              <div class="hero-worst" id="worst-slot"></div>

              <div class="panel diag-panel">
                <div id="diag-brief"></div>
              </div>

              <div class="panel assets-panel">
                <div class="panel-head"><h3>Machines</h3><span class="meta" id="assets-meta">0</span></div>
                <div class="asset-list" id="asset-list"></div>
              </div>

              <div class="panel inspector-panel">
                <div class="panel-head"><h3>Machine inspector</h3><span class="meta" id="insp-cam">click a machine to fly to it</span></div>
                <div class="insp-head">
                  <span class="who" id="insp-who">Select a machine</span>
                  <span class="tag cool" id="insp-tag">cool</span>
                </div>
                <div class="insp-grid">
                  <div class="field"><label for="insp-name">Name</label><input id="insp-name" type="text" maxlength="24" autocomplete="off"></div>
                  <div class="field"><label for="insp-zone">Zone</label><input id="insp-zone" type="text" maxlength="16" autocomplete="off"></div>
                  <div class="field"><label for="insp-load">Load %</label><input id="insp-load" type="number" min="0" max="100" step="1"></div>
                  <div class="field"><label for="insp-temp">Temp °C</label><input id="insp-temp" type="number" min="-25" max="140" step="1"></div>
                  <div class="field"><label for="insp-scrap">Scrap %</label><input id="insp-scrap" type="number" min="0" max="100" step="0.5"></div>
                  <div class="field"><label for="insp-kw">Power kW</label><input id="insp-kw" type="number" min="0" max="500" step="1"></div>
                  <div class="field"><label for="insp-active">Status</label><select id="insp-active"><option value="1">Running</option><option value="0">Offline</option></select></div>
                  <div class="field"><label for="insp-burn">Burn · risk</label><input id="insp-burn" type="text" readonly tabindex="-1"></div>
                </div>
              </div>

              <div class="quick-export">
                <div class="qe-text">
                  <span class="meta live">EXCEL TWIN READY</span>
                  <b>Live formulas, map &amp; rail</b>
                  <span>Re-wired on every edit</span>
                </div>
                <button class="btn primary small" id="btn-export-3" type="button">Export <kbd>E</kbd></button>
              </div>
            </div>

            <!-- Drawer Tab 2: Paint 16x16 -->
            <div class="rtab-panel" data-rpanel="paint" data-rtab-panel="paint">
              <div class="panel paint-panel">
                <div class="panel-head"><h3>Floor plan editor</h3><span class="meta" id="plan-meta">16×16</span></div>
                <div class="grid-frame">
                  <canvas id="editor" width="512" height="512" aria-label="16 by 16 floor plan editor"></canvas>
                  <i class="corner tl"></i><i class="corner tr"></i><i class="corner bl"></i><i class="corner br"></i>
                </div>
                <div class="tools" id="tools" role="group" aria-label="Paint tools">
                  <button class="tool active" type="button" data-tool="red" title="Bottleneck machine — drag across cells to grow one machine"><span class="swatch"></span>Bottleneck</button>
                  <button class="tool" type="button" data-tool="cool" title="Support machine — drag to grow"><span class="swatch"></span>Machine</button>
                  <button class="tool" type="button" data-tool="wall" title="Structural wall"><span class="swatch"></span>Wall</button>
                  <button class="tool" type="button" data-tool="floor" title="Floor / erase a cell"><span class="swatch"></span>Erase</button>
                </div>
                <div class="editor-foot">
                  <span class="stat" id="plan-stat">…</span>
                  <button class="btn small ghost" id="btn-clear" type="button" title="Clear the whole grid to floor">Clear</button>
                </div>
              </div>
            </div>

            <!-- Drawer Tab 3: DDA X-Ray Probe -->
            <div class="rtab-panel" data-rpanel="xray" data-rtab-panel="xray">
              <div class="panel xray-panel">
                <div class="panel-head"><h3>Sheet-Engine X-Ray</h3><span class="meta">DDA · 56×32</span></div>
                <div class="xray-bezel">
                  <div class="xray-head"><span>OPTICAL PROBE</span><span>RAYCAST MIRROR</span></div>
                  <div class="xray-wrap">
                    <canvas id="dda" width="448" height="256" aria-label="DDA raycast X-Ray view"></canvas>
                    <div class="scan"></div>
                  </div>
                  <div class="xray-foot" id="xray-probe">probe —</div>
                </div>
                <p class="hint" style="margin-top:12px">This 56×32 integer DDA raycaster runs in sync with the 3D rail camera and mirrors the exact cell intersection logic written to the exported Excel <b>Path</b> and <b>Map</b> sheets.</p>
              </div>
            </div>
          </div>
        </aside>
      </div>

      <div class="twin-bottom-dock">
        <div class="hud-worst" id="hud-worst" aria-live="polite"></div>

        <div class="twin-railbar">
          <button class="play-btn" id="btn-play" type="button" aria-label="Play or pause the rail tour (Space)">
            <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M8 5v14l11-7z"/></svg>
          </button>
          <div class="time-wrap">
            <div class="time-labels">
              <span>RAIL TOUR</span>
              <span id="t-label"><b>T 0.0</b> · step 0 / 99</span>
            </div>
            <input type="range" id="timeline" min="0" max="100" step="0.25" value="0" aria-label="Rail timeline, Path_T 0 to 100">
          </div>
          <select class="speed-select" id="speed" aria-label="Tour speed">
            <option value="0.5">0.5×</option>
            <option value="1" selected>1×</option>
            <option value="2">2×</option>
            <option value="4">4×</option>
          </select>
          <button class="btn small ghost replay-build-btn" id="btn-replay-build" type="button" title="Replay the 3D build reveal">Replay build</button>
        </div>

        <div class="rail-telemetry">
          <span class="tag" id="hud-mode">LIVE DIORAMA</span>
          <span class="tag mode-free" id="hud-cam">x — · y — · yaw —</span>
        </div>
      </div>
    </section>

    <!-- ============================================================ 03 SHIFT & WHAT-IF -->
    <section class="mode-stage stage-shift" id="stage-shift" data-stage="shift" aria-label="Shift log merge and What-If lab" hidden>
      <div class="stage-container shift-container">
        <div class="stage-head">
          <div>
            <div class="eyebrow">03 · SHIFT NORMALIZATION · SCENARIO SHOCKS · DETERMINISTIC COST MODEL</div>
            <h2>Shift &amp; What-If Lab</h2>
          </div>
          <span class="meta live" id="intel-meta">twin synced</span>
        </div>

        <div class="panel diag-panel">
          <div id="shift-diag-brief"></div>
        </div>

        <div class="panel alerts-panel" id="alerts-panel">
          <div id="alerts-mount"></div>
        </div>

        <div class="shift-grid">
          <div class="shift-col">
            <div class="panel">
              <div class="panel-head"><h3>Shift log merge</h3><span class="meta">CSV / TSV · MESSY OK</span></div>
              <div class="dropzone" id="csv-drop" role="button" tabindex="0" aria-label="Drop or choose a CSV shift log">
                <input type="file" id="csv-file" accept=".csv,.tsv,.txt,text/csv">
                <div class="dz-title">Drop a shift log or click to browse</div>
                <div class="dz-sub">Handles CSV, TSV, Nepali headers, % flags, and 3-phase A to kW conversion</div>
              </div>
              <div class="chips" id="csv-chips">
                <button class="chip" type="button" data-csv="pet">PET log</button>
                <button class="chip" type="button" data-csv="cold">Cold chain</button>
                <button class="chip" type="button" data-csv="campus">Campus</button>
                <button class="chip" type="button" data-csv="works">Works log</button>
              </div>
              <details class="paste-import">
                <summary>Paste from Excel / import .xlsx</summary>
                <textarea id="import-paste" placeholder="Paste rows from Excel or Sheets (tab-separated)…" aria-label="Paste shift-log rows from Excel or Sheets"></textarea>
                <div class="paste-actions">
                  <button id="btn-import-paste" type="button" class="btn small">Merge pasted table</button>
                  <button id="btn-import-xlsx" type="button" class="btn small ghost">Choose .xlsx…</button>
                  <input id="import-xlsx" type="file" accept=".xlsx,.xlsm" hidden>
                </div>
              </details>
              <div class="log" id="csv-log" aria-live="polite"></div>
            </div>

            <div class="panel">
              <div class="panel-head"><h3>Cost model parameters</h3><span class="meta">NPR / HR LEDGER</span></div>
              <div class="params-grid">
                <div class="field"><label for="p-downtime">Downtime NPR/hr</label><input id="p-downtime" type="number" min="0" max="100000" step="50" value="2500"></div>
                <div class="field"><label for="p-tariff">Tariff NPR/kWh</label><input id="p-tariff" type="number" min="0" max="100" step="0.5" value="12.5"></div>
                <div class="field"><label for="p-units">Units / hr</label><input id="p-units" type="number" min="0" max="100000" step="10" value="600"></div>
                <div class="field"><label for="p-margin">Margin NPR/unit</label><input id="p-margin" type="number" min="0" max="10000" step="1" value="18"></div>
              </div>
              <p class="hint" style="margin-top:12px"><b>Burn = Energy + Scrap Loss + Risk Cost.</b> Every parameter maps directly to <code>Data!$T$6:$T$9</code> in the exported Excel workbook.</p>
            </div>

            <div class="panel" id="judge-numbers-panel">
              <div class="panel-head"><h3>Judge sheet numbers</h3><span class="meta">TYPE FROM THE WRITTEN CARD</span></div>
              <div id="judge-numbers-mount"></div>
            </div>

            <div class="panel" id="assumptions-panel">
              <div class="panel-head"><h3>Assumptions &amp; sources</h3><span class="meta">EDITABLE · CITED</span></div>
              <div id="assumptions"></div>
            </div>

            <div class="panel">
              <div class="panel-head"><h3>Stress &amp; scenario shocks</h3><span class="meta">PREVIEW ONLY</span></div>
              <div class="stress-head">
                <span class="hint">Stress multiplier</span>
                <span class="s-val" id="stress-val">×1.00</span>
                <span class="s-note" id="stress-note">baseline</span>
              </div>
              <input type="range" class="stress" id="stress" min="50" max="140" step="1" value="100" aria-label="Stress multiplier">
              <div class="shock-chips" id="shock-chips">
                <button class="shock" type="button" data-shock="tariff"><b>Tariff +20%</b><span>energy bill</span></button>
                <button class="shock" type="button" data-shock="load"><b>Rush +15%</b><span>load on every line</span></button>
                <button class="shock" type="button" data-shock="heat"><b>Heatwave +12°C</b><span>ambient spike</span></button>
                <button class="shock" type="button" data-shock="scrap"><b>Scrap spike +2 pts</b><span>quality drift</span></button>
              </div>
              <div class="shock-readout" id="shock-readout"></div>
            </div>
          </div>

          <div class="shift-col">
            <div class="panel copilot-panel" id="copilot">
              <div class="panel-head"><h3>Cost model &amp; playbook</h3><span class="meta">DETERMINISTIC · AUDITABLE</span></div>
              <div id="roi-why"></div>
              <div id="roi-list"></div>
              <div id="roi-total"></div>
            </div>

            <div class="panel" id="ai-triage-panel">
              <div class="panel-head"><h3>AI triage agent</h3><span class="meta">PROPOSES · ENGINE VERIFIES</span></div>
              <div id="ai-triage-mount"></div>
            </div>

            <div class="panel sens-panel" id="sens-panel">
              <div class="panel-head"><h3>What moves the bill</h3><span class="meta">±30% · ONE AT A TIME</span></div>
              <div id="sens-mount"></div>
            </div>

            <div class="panel">
              <div class="panel-head"><h3>Fix &amp; Compare Playbook</h3><span class="meta">INTERVENTION</span></div>
              <div id="fix-compare"></div>
            </div>

            <div class="panel" id="audit-panel">
              <div class="panel-head"><h3>Audit trail</h3><button class="btn small ghost" id="btn-audit-clear" type="button" title="Clear the local audit trail">Clear</button></div>
              <div id="audit-list" aria-live="polite"></div>
            </div>

            <details class="ai-section" id="ai-section">
              <summary>Optional AI layer · deterministic core</summary>
              <div id="ai-mount"></div>
            </details>
          </div>
        </div>
      </div>
    </section>

    <!-- ============================================================ 04 WORKBOOK -->
    <section class="mode-stage stage-export" id="stage-export" data-stage="export" aria-label="Live workbook and formula tracer" hidden>
      <div class="stage-container export-container">
        <div class="panel export-hero">
          <div class="export-hero-top">
            <div class="ready">
              <div class="ring" id="ready-ring" style="--ok:1"><span id="ready-pct">—</span></div>
              <div class="r-text">
                <div class="meta" id="export-meta">.xlsx · golden template</div>
                <div class="r-title" id="ready-title">Pre-flight</div>
                <div class="r-sub" id="ready-sub">…</div>
              </div>
            </div>
            <div class="export-hero-actions">
              <button class="btn primary" id="btn-export-2" type="button">Download .xlsx workbook <kbd>E</kbd></button>
              <button class="btn ghost small" id="btn-brief" type="button" title="Printable one-page shift receipt — before/after, top 3 actions, assumptions">Shift receipt (print)</button>
              <button class="btn ghost small" id="ai-report-btn" type="button" title="Download a Markdown shift brief — deterministic, works offline">Shift brief (.md)</button>
            </div>
          </div>

          <div id="export-result"></div>

          <div class="checks" id="checks"></div>
        </div>

        <div class="panel parity-panel" id="parity-panel">
          <div class="panel-head"><h3>Parity proof</h3><button class="btn small ghost" id="btn-parity" type="button" title="Re-parse the generated workbook and diff every numeric cell against the live model">Re-verify workbook</button></div>
          <div id="parity-out" aria-live="polite"><p class="parity-idle">Re-verify builds the .xlsx in memory, re-parses it with JSZip, and diffs every numeric cell against the JavaScript cost model.</p></div>
        </div>

        <div class="panel recalc-panel" id="recalc-panel">
          <div class="panel-head"><h3>Recalc proof · Excel formulas, recomputed here</h3><button class="btn small ghost" id="btn-recalc" type="button" title="Re-evaluate the workbook's own formulas from raw inputs — no cached values trusted">Recalculate formulas</button></div>
          <p class="recalc-copy">Edit a raw input below and press <b>Recalculate formulas</b>. Every formula cell in the built workbook is re-evaluated from its inputs (the cached values are ignored) and compared cell by cell with the JavaScript twin.</p>
          <div class="recalc-inputs">
            <label for="rc-tariff">Data!T7 tariff <span>NPR/kWh</span><input id="rc-tariff" type="number" step="0.5" min="0" max="100"></label>
            <label for="rc-load">Data!D6 load <span>%</span><input id="rc-load" type="number" step="1" min="0" max="100"></label>
            <label for="rc-kw">Data!G6 power <span>kW</span><input id="rc-kw" type="number" step="1" min="0" max="500"></label>
            <label for="rc-active">Data!H6 active <span>0 / 1</span><select id="rc-active"><option value="1">1</option><option value="0">0</option></select></label>
            <button class="btn small ghost" id="rc-reset" type="button">Reset to model</button>
          </div>
          <div id="recalc-out" aria-live="polite"><p class="parity-idle">Baseline inputs loaded. Press Recalculate to evaluate the workbook's formulas in the browser.</p></div>
        </div>

        <div class="panel excel-panel" id="excel-panel">
          <div class="panel-head">
            <h3>Live Excel bridge <span class="xl-chip" id="xl-status">EXCEL BRIDGE OFFLINE</span></h3>
            <button class="btn small ghost" id="btn-xl-retry" type="button" title="Check whether the local Excel bridge (npm run excel) is running">Check bridge</button>
          </div>
          <p class="excel-copy">Optional local bridge (<code>npm run excel</code>). It hands the generated workbook to <b>real desktop Excel</b>, forces a full recalculation there and reads the values back — so Excel itself proves the parity. Edit a cell in Excel, press <b>Pull edits from Excel</b>, and the twin re-prices from the workbook. Not needed for the offline core.</p>
          <div class="excel-actions">
            <button class="btn primary small" id="btn-xl-open" type="button" disabled>Open in Excel</button>
            <button class="btn small ghost" id="btn-xl-verify" type="button" disabled>Verify in Excel</button>
            <button class="btn small ghost" id="btn-xl-pull" type="button" disabled title="Read the edited inputs from the open Excel workbook and re-price the twin">Pull edits from Excel</button>
            <button class="btn small ghost" id="btn-xl-close" type="button" disabled>Close Excel file</button>
          </div>
          <div id="excel-out" aria-live="polite"><p class="parity-idle">Bridge offline — run <code>npm run excel</code> in a second terminal, then press <b>Check bridge</b>. Everything else on this page works without it.</p></div>
        </div>

        <div class="panel wb-panel">
          <div class="wb-strip">
            <div class="wb-sheets" role="tablist" aria-label="Workbook sheets">
              <button class="sheet-pill" type="button" role="tab" data-wbv="readme">Read Me</button>
              <button class="sheet-pill" type="button" role="tab" data-wbv="dashboard">Dashboard</button>
              <button class="sheet-pill active" type="button" role="tab" data-wbv="data">Data</button>
              <button class="sheet-pill" type="button" role="tab" data-wbv="map">Map</button>
              <button class="sheet-pill" type="button" role="tab" data-wbv="twin">Twin View</button>
              <button class="sheet-pill" type="button" role="tab" data-wbv="path">Path</button>
            </div>
            <div class="wb-tools">
              <span class="meta" id="wb-range">Data!A6:Q9</span>
              <button class="btn small" id="btn-fcam" type="button" title="Walk the Excel formula chain for this machine, step by step"><span class="fcam-ico">▶</span><span class="fcam-lbl">Formula Cam</span></button>
            </div>
          </div>

          <div class="wb-scroll" id="wb-scroll">
            <table class="wb-grid" id="wb-grid"></table>
          </div>
          <div class="wb-other" id="wb-other" hidden></div>

          <div class="wb-tracer">
            <div class="wb-formula">
              <span class="wb-ref" id="wb-ref">Data!L6</span>
              <code id="wb-formula">=IF($H6=0,0,ROUND(N6+O6+P6,0))</code>
            </div>
            <div class="wb-chain" id="wb-chain">Click any cell above to inspect its exact Excel 2007-safe formula and upstream precedent cells.</div>
          </div>
        </div>
      </div>
    </section>

    <!-- ============================================================ STORY KEYNOTE -->
    <div class="story-card" id="story-card" hidden>
      <div class="story-head">
        <span class="story-kicker" id="story-kicker">GUIDED DEMO</span>
        <span class="story-count" id="story-count">1 / 5</span>
      </div>
      <div class="story-grid">
        <div class="story-copy">
          <h2 id="story-title">—</h2>
          <p id="story-body">—</p>
          <p class="story-caption" id="story-caption"></p>
        </div>
        <div class="story-metric" id="story-metric"></div>
      </div>
      <div class="story-progress" aria-hidden="true"><i id="story-progress-bar"></i></div>
      <div class="story-foot">
        <div class="story-dots" id="story-dots"></div>
        <div class="story-nav">
          <button class="btn small ghost" id="story-auto" type="button" title="Auto-play all 5 beats (Space)">▶ Auto-play</button>
          <button class="btn small ghost" id="story-exit" type="button">Exit demo</button>
          <button class="btn small primary" id="story-next" type="button">Next</button>
        </div>
      </div>
    </div>
  </main>

  <footer class="statusbar">
    <div class="st-left"><span id="status-text">Booting…</span></div>
    <div class="keys">
      <span><kbd>C</kbd> capture</span><span><kbd>Space</kbd> walk tour</span><span><kbd>Drag</kbd> orbit</span><span><kbd>1</kbd>–<kbd>4</kbd> presets</span><span><kbd>V</kbd> shot</span><span><kbd>X</kbd> cutaway</span><span><kbd>G</kbd> ghost</span><span><kbd>R</kbd> rail</span><span><kbd>W</kbd> wipe</span><span><kbd>L</kbd> lens</span><span><kbd>E</kbd> export</span><span><kbd>?</kbd> help</span>
    </div>
  </footer>

  <div class="toasts" id="toasts" aria-live="polite"></div>
</div>

<div id="brief-sheet" hidden aria-label="Printable shift receipt">
  <div class="brief-bar">
    <span>Shift receipt · one page · A4</span>
    <span class="brief-bar-actions">
      <button class="btn small" id="brief-print" type="button">Print / Save PDF</button>
      <button class="btn small ghost" id="brief-close" type="button">Close (Esc)</button>
    </span>
  </div>
  <div id="brief-mount"></div>
</div>

<dialog class="overlay" id="help-overlay" aria-label="Help">
  <div class="dialog">
    <div class="dialog-head">
      <div>
        <h2>Paper Twin — from paper to a living workbook</h2>
        <div class="sub">SKETCH-ENGINE v2 · OFFLINE · BUILT FOR CATALYST 2026, BIRATNAGAR</div>
      </div>
      <button class="btn icon close" data-close type="button" aria-label="Close help">×</button>
    </div>
    <div class="dialog-body">
      <div class="help-body">
        <div>
          <h3>The 60-second workflow</h3>
          <ol>
            <li><strong>01 Capture</strong> — open Capture mode, choose a sample sketch or upload your own photo, drag the four corner reticles and click <em>Build twin</em>. The review strip flags low-confidence cells; fix any misread cell in the <em>Paint 16×16</em> drawer tab.</li>
            <li><strong>02 Twin</strong> — drag to orbit the factory twin, scroll to zoom, or toggle <em>Walk</em> (Space) for the first-person rail tour. <em>Ghost</em> (G) overlays the pre-fix layout; click <em>Apply Fix</em> on the bottom dock or open <em>Inspect</em> for the 16×16 editor, X-Ray probe and camera shots.</li>
            <li><strong>03 Shift &amp; What-If</strong> — drop a messy CSV, paste rows from Excel / Sheets or import an <em>.xlsx</em> shift register. The deterministic cost model (no LLM in the math) shows the root-cause breakdown and ranked ROI rows with expandable formula chains and Excel cell references. Check the <em>Assumptions &amp; sources</em> panel, run Tariff/Rush/Heatwave/Scrap shocks, and click <em>Fix &amp; Compare</em> for hourly, weekly and annual NPR savings. Every capture, edit, parameter change, playbook and export is logged in the <em>Audit trail</em>.</li>
            <li><strong>04 Workbook</strong> — inspect the Data ledger, click any cell to trace its Excel precedent chain, preview Dashboard/Map/Path/Read Me, run <em>Parity proof</em> to re-parse the generated workbook and diff every numeric cell against the model, then download the validated <em>.xlsx</em> file.</li>
          </ol>
        </div>
        <div>
          <h3>Keyboard shortcuts</h3>
          <div class="help-keys">
            <kbd>C</kbd><span>Open Capture mode</span>
            <kbd>Drag</kbd><span>Orbit the diorama · scroll to zoom</span>
            <kbd>Space</kbd><span>Play / pause the rail walk tour</span>
            <kbd>W A S D</kbd><span>Walk free in Walk mode</span>
            <kbd>1 2 3 4</kbd><span>Load PET Line, Cold Chain, Campus, Biratnagar Works presets</span>
            <kbd>V</kbd><span>Cycle camera shots: hero, bottleneck, cutaway, walk</span>
            <kbd>X</kbd><span>Toggle exploded X-ray cutaway</span>
            <kbd>G</kbd><span>Ghost overlay of the pre-fix layout</span>
            <kbd>R</kbd><span>Show / hide the rail</span>
            <kbd>L</kbd><span>Cycle lens: Natural, Risk, Burn</span>
            <kbd>F</kbd><span>Follow the rail / walk free</span>
            <kbd>W</kbd><span>Before / after paper wipe (after a sketch build)</span>
            <kbd>E</kbd><span>Export the workbook</span>
            <kbd>?</kbd><span>Toggle this help</span>
          </div>
          <div class="help-note">
            <b>Deterministic by design.</b> Burn = energy + scrap loss + risk cost, evaluated in JavaScript and mirrored cell-for-cell in Excel — no LLM touches the arithmetic. Everything runs 100% offline in your browser: image rectification, rail pathfinding, the 3D twin, the DDA X-Ray, the OOXML patcher and the workbook parity check. Install it from the topbar for a standalone window; the badge reads <em>OFFLINE · LOCAL</em> when the network is down.
          </div>
          <div class="help-note help-ai-note">
            <b>Optional AI layer (off by default).</b> Paper Twin is a deterministic, offline tool: the capture, the 3D twin, the cost model and the Excel workbook never call a model. If you explicitly run the local AI gateway, an optional drawer (hidden on stage) can propose a sketch grid, reword playbook actions, tidy messy shift-log headers and transcribe a spoken question; only then do the relevant model numbers, a short question, and (for sketch/voice) a small image or audio clip leave your browser for that local gateway. The API key never reaches the browser. With no gateway — the default — every control falls back to the same deterministic core, and the Shift brief (.md) still downloads offline.
          </div>
        </div>
      </div>
    </div>
  </div>
</dialog>
`;
