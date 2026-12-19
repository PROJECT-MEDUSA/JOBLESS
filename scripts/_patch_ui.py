import io, sys

p = 'src/main.ts'
s = io.open(p, encoding='utf-8').read()

def rep(old, new, count=1):
    global s
    if old not in s:
        print('MISSING:', old[:80].replace('\n', '\\n'))
        sys.exit(1)
    s = s.replace(old, new, count)

# 1. Skeleton -> shell module.
start = s.index("const app = $('#app');")
end = s.index("// ---------------------------------------------------------------------------\n// Element refs")
s = s[:start] + "const app = $('#app');\napp.innerHTML = SHELL_HTML;\n\n" + s[end:]

rep("import './styles.css';", "import './styles.css';\nimport { SHELL_HTML } from './shell';")
rep("import { createTwin, type CameraState, type TwinHandle } from './twin';",
    "import { createTwin, type CameraState, type TwinHandle, type TwinView } from './twin';")

# 2. Hero header + right tabs helpers before recompile.
rep("// ---------------------------------------------------------------------------\n// Recompile + apply\n// ---------------------------------------------------------------------------\n",
"""// ---------------------------------------------------------------------------
// Hero header + right tabs
// ---------------------------------------------------------------------------

type RightTab = 'machines' | 'workbook' | 'model';

function setRTab(tab: RightTab): void {
  $$('#rtabs .rtab').forEach((b) => b.classList.toggle('active', b.dataset.rtab === tab));
  $$('.rtab-panel').forEach((p) => p.classList.toggle('active', p.dataset.rpanel === tab));
}

function setViewUi(v: TwinView): void {
  $$('#view-seg button').forEach((b) => b.classList.toggle('active', b.dataset.view === v));
}

function renderHeroHeader(): void {
  if (!doc || !cart) return;
  $('#hero-title').textContent = doc.title;
  const src = doc.source === 'offline-cv' ? 'CAPTURED SKETCH' : doc.source === 'paint' ? 'PAINTED PLAN' : 'PRESET PLANT';
  $('#hero-source').textContent = src;
  const n = viewCart.assets.length;
  const rail = cart.rail.length;
  $('#hero-chips').textContent = `${n} machine${n === 1 ? '' : 's'} · ${rail} rail pts · ${fmt1(cart.meta.compileMs)} ms`;
}

// ---------------------------------------------------------------------------
// Recompile + apply
// ---------------------------------------------------------------------------
""")

rep("  drawEditor();\n  renderPlanStat();", "  drawEditor();\n  renderPlanStat();\n  renderHeroHeader();")
rep("  renderWorst();\n  renderTotals();\n  renderList();\n  syncInspector(false);\n  frameState = twin ? twin.getCamera() : frameState;\n  refreshXray();\n}",
    "  renderWorst();\n  renderTotals();\n  renderList();\n  syncInspector(false);\n  renderHeroHeader();\n  frameState = twin ? twin.getCamera() : frameState;\n  refreshXray();\n}")

# 3. showAsset.
rep("""function showAsset(id: number): void {
  selectAsset(id);
  if (twin) {
    twin.focusAsset(id);
    twin.setPlaying(false);
  }
  setStep('twin');
  syncPlay(false);
}""",
"""function showAsset(id: number): void {
  selectAsset(id);
  setRTab('machines');
  if (twin) twin.focusAsset(id);
  setStep('twin');
  syncPlay(false);
}""")

# 4. HUD.
rep("""    const modeEl = $('#hud-mode');
    const free = state.mode === 'free';
    modeEl.textContent = free ? 'FREE WALK · WASD' : twin && twin.isPlaying() ? 'RAIL TOUR · PLAYING' : 'RAIL TOUR · PAUSED';
    modeEl.style.color = free ? '#fcd34d' : '';
    const cam = $('#hud-cam');
    cam.classList.toggle('mode-free', free);
    cam.innerHTML = `x <b>${state.x.toFixed(1)}</b> · y <b>${state.y.toFixed(1)}</b> · yaw <b>${deg}°</b> · T <b>${t.toFixed(1)}</b>`;""",
"""    const modeEl = $('#hud-mode');
    const cam = $('#hud-cam');
    const free = state.mode === 'free';
    const diorama = state.mode === 'diorama';
    modeEl.textContent = diorama
      ? 'DIORAMA · DRAG TO ORBIT'
      : free
        ? 'FREE WALK · WASD'
        : twin && twin.isPlaying()
          ? 'RAIL TOUR · PLAYING'
          : 'RAIL TOUR · PAUSED';
    modeEl.style.color = diorama ? '#7dd3fc' : free ? '#fcd34d' : '';
    cam.classList.toggle('mode-free', !diorama);
    cam.innerHTML = diorama
      ? `x <b>${state.x.toFixed(1)}</b> · z <b>${state.y.toFixed(1)}</b> · orbit <b>${deg}°</b>`
      : `x <b>${state.x.toFixed(1)}</b> · y <b>${state.y.toFixed(1)}</b> · yaw <b>${deg}°</b> · T <b>${t.toFixed(1)}</b>`;""")

# 5. X-Ray probe camera: follow the rail pointer while in diorama mode.
rep("""  const cam = twin ? twin.getCamera() : frameState;
  const maxBurn = Math.max(1, ...viewCart.assets.map((a) => a.burn));""",
"""  const cam = twin ? twin.getCamera() : frameState;
  let probeCam = { x: cam.x, y: cam.y, yaw: cam.yaw };
  if (cam.mode === 'diorama' && viewCart.rail.length) {
    const ptr = triagePointer(viewCart, twin ? twin.getT() : 0);
    probeCam = { x: ptr.x, y: ptr.y, yaw: (ptr.headingDeg * Math.PI) / 180 };
  }
  const maxBurn = Math.max(1, ...viewCart.assets.map((a) => a.burn));""")
rep("const frame = renderDDA(scene, { x: cam.x, y: cam.y, yaw: cam.yaw }, 56, 32, lens);",
    "const frame = renderDDA(scene, probeCam, 56, 32, lens);")

# 6. initTwin callbacks / options.
rep("""        onModeChange: (state, t, playing, following) => {
          frameState = state;
          syncPlay(playing);
          setFollowUi(following && state.mode === 'rail');
          syncTime(t);
          refreshXray();
        },
      },
      { reduceMotion: window.matchMedia('(prefers-reduced-motion: reduce)').matches },
    );""",
"""        onModeChange: (state, t, playing, following) => {
          frameState = state;
          syncPlay(playing);
          setFollowUi(following && state.mode === 'rail');
          setViewUi(handle?.getView() ?? 'diorama');
          syncTime(t);
          refreshXray();
        },
        onAssetClick: (id) => showAsset(id),
      },
      { reduceMotion: window.matchMedia('(prefers-reduced-motion: reduce)').matches, labelHost: $('#stage') },
    );""")
rep("    handle.setLabelsVisible(labelsVisible);\n    handle.setFollowRail(true);\n    handle.setSpeed(1);",
    "    handle.setLabelsVisible(labelsVisible);\n    handle.setSpeed(1);")

# 7. Right tabs + view seg + export button handlers.
rep("""$('#btn-export').addEventListener('click', () => void runExport());""",
"""$('#btn-export').addEventListener('click', () => void runExport());
$('#btn-export-2').addEventListener('click', () => void runExport());
$$('#rtabs .rtab').forEach((btn) => {
  btn.addEventListener('click', () => setRTab(btn.dataset.rtab as RightTab));
});
$$('#view-seg button').forEach((btn) => {
  btn.addEventListener('click', () => {
    if (!twin) return;
    const v = btn.dataset.view as TwinView;
    twin.setView(v);
    setViewUi(v);
    if (v === 'diorama') syncPlay(false);
  });
});""")

# 8. Export switches right tab.
rep("    setStep('export');\n    toast(`Workbook exported", "    setStep('export');\n    setRTab('workbook');\n    toast(`Workbook exported")

# 9. Capture build -> diorama reveal.
rep("""  capDialog.close();
  setStep('map');
  if (twin) {
    twin.setT(0);
    twin.setFollowRail(true);
    twin.setPlaying(true);
    syncPlay(true);
  }
  const ms = cap.analysis?.ms ?? 0;""",
"""  capDialog.close();
  setStep('twin');
  if (twin) {
    twin.setT(0);
    twin.setView('diorama');
    syncPlay(false);
  }
  setViewUi('diorama');
  const ms = cap.analysis?.ms ?? 0;""")

# 10. Boot without auto-play: land on the diorama.
rep("""if (twin && twin.webgl) {
  twin.setCartridge(viewCart);
  twin.setFollowRail(true);
  twin.setPlaying(true);
  syncPlay(true);
}
setStep('twin');""",
"""if (twin && twin.webgl) {
  twin.setCartridge(viewCart);
  setViewUi('diorama');
  syncPlay(false);
}
setStep('twin');""")

# 11. Steps click: export tab.
rep("""    if (li.dataset.step === 'capture') void openCapture();""",
"""    if (li.dataset.step === 'capture') void openCapture();
    if (li.dataset.step === 'export') setRTab('workbook');
    if (li.dataset.step === 'map') setRTab('machines');""")

io.open(p, 'w', encoding='utf-8', newline='\n').write(s)
print('patched ok')
