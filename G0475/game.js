(() => {
  const canvas = document.getElementById("gameCanvas");
  const ctx = canvas.getContext("2d");

  const startOverlay = document.getElementById("startOverlay");
  const startBtn = document.getElementById("startBtn");
  const retryBtn = document.getElementById("retryBtn");
  const hudIntegrity = document.getElementById("hud-integrity");
  const hudStage = document.getElementById("hud-stage");
  const hudScore = document.getElementById("hud-score");

  const W = canvas.width;
  const H = canvas.height;

  const STAGES = [
    {
      isTutorial: true,
      subsystem: "TUTORIAL // SAFE_MODE_INIT",
      prereq: "PREREQ: NONE",
      restoresService: "SAFE_MODE_CORE",
      symptom: "System Restore tutorial: select the safe restore point to begin.",
      options: [
        { label: "LOAD VERIFIED RESTORE POINT", cmd: "sysrestore --point=clean_01", correct: true },
        { label: "WIPE RECOVERY PARTITION", cmd: "diskpart --clean-all", correct: false },
        { label: "SKIP DIAGNOSTIC CHECK", cmd: "boot --force-unsafe", correct: false }
      ]
    },
    {
      isTutorial: false,
      subsystem: "BOOTLOADER // MBR_01",
      prereq: "PREREQ: SAFE_MODE_CORE",
      restoresService: "BOOT_MANAGER",
      symptom: "Corrupted partition table signature (0x55AA missing).",
      options: [
        { label: "REBUILD MBR & VERIFY", cmd: "bootrec /fixmbr", correct: true },
        { label: "FORMAT SYSTEM DRIVE", cmd: "format c: /fs:ntfs", correct: false },
        { label: "DISABLE ACPI TABLE", cmd: "bcdedit /set acpi off", correct: false }
      ]
    },
    {
      isTutorial: false,
      subsystem: "KERNEL // MEM_PAGING",
      prereq: "PREREQ: BOOT_MANAGER",
      restoresService: "VIRTUAL_MEM_DAEMON",
      symptom: "Page fault storm in non-paged pool (IRQ_NOT_LESS).",
      options: [
        { label: "OVERCLOCK BUS CLOCK", cmd: "sysctl bus.freq=+20%", correct: false },
        { label: "FLUSH & REMAP PAGE TABLE", cmd: "kmem --remap-tlb --verify", correct: true },
        { label: "KILL SWAP DAEMON", cmd: "kill -9 swapd", correct: false }
      ]
    },
    {
      isTutorial: false,
      subsystem: "NETWORK // TLS_GATEWAY",
      prereq: "PREREQ: VIRTUAL_MEM_DAEMON",
      restoresService: "TLS_NET_STACK",
      symptom: "Loopback socket flooded; rogue packet injection active.",
      options: [
        { label: "ISOLATE NIC & ROTATE KEYS", cmd: "netctl isolate && tls-rekey", correct: true },
        { label: "OPEN ALL FIREWALL PORTS", cmd: "ufw allow 0:65535", correct: false },
        { label: "FLUSH DNS ONLY", cmd: "ipconfig /flushdns", correct: false }
      ]
    },
    {
      isTutorial: false,
      subsystem: "AUTH // ROOT_VAULT",
      prereq: "PREREQ: TLS_NET_STACK",
      restoresService: "ROOT_AUTH_VAULT",
      symptom: "Expired enclave certificate blocking kernel sign-off.",
      options: [
        { label: "BYPASS SIGNATURE CHECK", cmd: "auth --no-verify", correct: false },
        { label: "RENEW ENCLAVE CERT CHAIN", cmd: "vault renew --chain=root", correct: true },
        { label: "RESET ALL USER PASSWORDS", cmd: "passwd --reset-all", correct: false }
      ]
    }
  ];

  const state = {
    mode: "title", // title | playing | won | lost
    stageIndex: 0,
    integrity: 100,
    score: 0,
    timeLeft: 18,
    maxTime: 18,
    hoverCard: -1,
    flashTimer: 0,
    flashColor: "#00f0ff",
    tutorialHintDone: false,
    heldKeys: new Set(),
    statusText: "AWAITING OPERATOR INPUT...",
    particles: [],
    packets: [],
    nodes: [],
    cards: []
  };

  function initBackgroundEntities() {
    state.particles = Array.from({ length: 36 }, () => ({
      x: Math.random() * W,
      y: Math.random() * H,
      vy: 15 + Math.random() * 35,
      size: 1 + Math.random() * 2,
      alpha: 0.15 + Math.random() * 0.35
    }));

    state.packets = Array.from({ length: 12 }, (_, i) => ({
      x: Math.random() * W,
      y: 70 + (i % 6) * 75,
      vx: 70 + Math.random() * 90,
      len: 18 + Math.random() * 30
    }));
  }

  function layoutCards() {
    const cardW = 270;
    const cardH = 128;
    const gap = 24;
    const startX = (W - (cardW * 3 + gap * 2)) / 2;
    const y = 345;
    state.cards = [0, 1, 2].map((idx) => ({
      x: startX + idx * (cardW + gap),
      y,
      w: cardW,
      h: cardH,
      shape: "rect",
      state: "idle",
      resetState: "idle"
    }));
  }

  function layoutNodes() {
    const startX = 140;
    const stepX = 170;
    const y = 78;
    state.nodes = STAGES.map((_, i) => ({
      x: startX + i * stepX,
      y,
      r: 20,
      shape: "circle",
      state: "idle",
      resetState: "idle"
    }));
  }

  function resetInteractiveObjects() {
    for (const node of state.nodes) {
      node.state = node.resetState;
    }
    for (const card of state.cards) {
      card.state = card.resetState;
    }
  }

  function startGame() {
    state.mode = "playing";
    state.stageIndex = 0;
    state.integrity = 100;
    state.score = 0;
    state.timeLeft = state.maxTime;
    state.hoverCard = -1;
    state.flashTimer = 0;
    state.tutorialHintDone = false;
    resetInteractiveObjects();
    state.statusText = "TUTORIAL ACTIVE // SELECT THE SAFE RESTORE STEP (HAZARDS INACTIVE)";
    startOverlay.classList.add("hidden");
    updateHud();
  }

  function updateHud() {
    hudIntegrity.textContent = `${Math.max(0, Math.round(state.integrity))}%`;
    hudStage.textContent = `${Math.min(state.stageIndex + (state.mode === "playing" ? 1 : 0), STAGES.length)} / ${STAGES.length}`;
    hudScore.textContent = `${state.score}`;
  }

  function selectOption(index) {
    if (state.mode !== "playing") return;
    const stage = STAGES[state.stageIndex];
    const option = stage.options[index];
    if (!option) return;

    if (option.correct) {
      if (state.nodes[state.stageIndex]) {
        state.nodes[state.stageIndex].state = "completed";
      }
      if (state.cards[index]) {
        state.cards[index].state = "completed";
      }
      if (stage.isTutorial) {
        state.tutorialHintDone = true;
      }
      const timeBonus = stage.isTutorial ? 100 : Math.round(state.timeLeft * 15);
      state.score += 200 + timeBonus;
      state.integrity = Math.min(100, state.integrity + 6);
      state.flashColor = "#22ff88";
      state.flashTimer = 0.35;
      state.stageIndex += 1;

      if (state.stageIndex >= STAGES.length) {
        state.mode = "won";
        state.statusText = "SYSTEM RECOVERED // ALL SUBSYSTEMS ONLINE";
      } else {
        state.timeLeft = state.maxTime;
        state.cards.forEach((c) => { c.state = c.resetState; });
        if (state.nodes[state.stageIndex]) {
          state.nodes[state.stageIndex].state = "selected";
        }
        state.statusText = `STEP VERIFIED (+${200 + timeBonus} PTS) // NEXT FAULT LOADED`;
      }
    } else {
      if (state.cards[index]) {
        state.cards[index].state = "selected";
      }
      state.integrity -= 28;
      state.score = Math.max(0, state.score - 50);
      state.flashColor = "#ff3b6b";
      state.flashTimer = 0.4;
      state.statusText = "INVALID PROTOCOL // KERNEL INTEGRITY DAMAGED (-28%)";

      if (state.integrity <= 0) {
        state.integrity = 0;
        state.mode = "lost";
        state.statusText = "KERNEL PANIC // SYSTEM RECOVERY FAILED";
      }
    }
    updateHud();
  }

  function getCanvasCoords(evt) {
    const rect = canvas.getBoundingClientRect();
    return {
      x: ((evt.clientX - rect.left) / rect.width) * W,
      y: ((evt.clientY - rect.top) / rect.height) * H
    };
  }

  canvas.addEventListener("mousemove", (evt) => {
    const pos = getCanvasCoords(evt);
    state.hoverCard = state.cards.findIndex(
      (c) => pos.x >= c.x && pos.x <= c.x + c.w && pos.y >= c.y && pos.y <= c.y + c.h
    );
  });

  canvas.addEventListener("click", (evt) => {
    if (state.mode === "won" || state.mode === "lost") {
      startGame();
      return;
    }
    if (state.mode !== "playing") return;
    const pos = getCanvasCoords(evt);
    const idx = state.cards.findIndex(
      (c) => pos.x >= c.x && pos.x <= c.x + c.w && pos.y >= c.y && pos.y <= c.y + c.h
    );
    if (idx !== -1) {
      selectOption(idx);
    }
  });

  window.addEventListener("keydown", (evt) => {
    if (evt.repeat) return;
    const key = evt.key.toLowerCase();
    if (state.heldKeys.has(key)) return;
    state.heldKeys.add(key);

    if (state.mode === "playing") {
      if (key === "1") selectOption(0);
      if (key === "2") selectOption(1);
      if (key === "3") selectOption(2);
    } else if ((state.mode === "won" || state.mode === "lost") && key === "r") {
      startGame();
    }
  });

  window.addEventListener("keyup", (evt) => {
    state.heldKeys.delete(evt.key.toLowerCase());
  });

  window.addEventListener("blur", () => {
    state.heldKeys.clear();
    state.hoverCard = -1;
  });

  startBtn.addEventListener("click", startGame);
  retryBtn.addEventListener("click", startGame);

  function update(dt) {
    for (const p of state.particles) {
      p.y += p.vy * dt;
      if (p.y > H) {
        p.y = -4;
        p.x = Math.random() * W;
      }
    }

    for (const pkt of state.packets) {
      pkt.x += pkt.vx * dt;
      if (pkt.x > W + pkt.len) {
        pkt.x = -pkt.len;
      }
    }

    if (state.flashTimer > 0) {
      state.flashTimer = Math.max(0, state.flashTimer - dt);
    }

    if (state.mode === "playing") {
      const currentStage = STAGES[state.stageIndex];
      if (!currentStage.isTutorial) {
        state.timeLeft -= dt;
      }
      if (state.timeLeft <= 0) {
        state.integrity -= 25;
        state.flashColor = "#ff3b6b";
        state.flashTimer = 0.4;
        if (state.integrity <= 0) {
          state.integrity = 0;
          state.mode = "lost";
          state.statusText = "TIMEOUT // SYSTEM INTEGRITY LOST";
        } else {
          state.timeLeft = state.maxTime;
          state.statusText = "WATCHDOG TIMEOUT (-25% INTEGRITY) // RETRY STEP";
        }
        updateHud();
      }
    }
  }

  function drawGrid() {
    // Low-contrast background layer separated from high-contrast usable objects
    ctx.fillStyle = "#03070e";
    ctx.fillRect(0, 0, W, H);

    // Subtle server rack silhouettes in background
    ctx.fillStyle = "rgba(12, 24, 42, 0.35)";
    ctx.fillRect(36, 40, 120, 460);
    ctx.fillRect(W - 156, 40, 120, 460);

    // Dim circuit traces
    ctx.strokeStyle = "rgba(0, 240, 255, 0.045)";
    ctx.lineWidth = 1;
    for (let x = 0; x <= W; x += 40) {
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, H);
      ctx.stroke();
    }
    for (let y = 0; y <= H; y += 40) {
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(W, y);
      ctx.stroke();
    }

    for (const pkt of state.packets) {
      ctx.strokeStyle = "rgba(0, 240, 255, 0.16)";
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(pkt.x, pkt.y);
      ctx.lineTo(pkt.x + pkt.len, pkt.y);
      ctx.stroke();
    }

    for (const p of state.particles) {
      ctx.fillStyle = `rgba(0, 240, 255, ${p.alpha})`;
      ctx.fillRect(p.x, p.y, p.size, p.size);
    }
  }

  function drawPipelineNodes() {
    for (let i = 0; i < state.nodes.length; i++) {
      const node = state.nodes[i];
      if (i < state.nodes.length - 1) {
        const next = state.nodes[i + 1];
        ctx.strokeStyle = node.state === "completed" ? "#22ff88" : "#1b3358";
        ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.moveTo(node.x + node.r + 2, node.y);
        ctx.lineTo(next.x - next.r - 2, next.y);
        ctx.stroke();
      }

      const isCompleted = node.state === "completed";
      const isSelected = node.state === "selected" || (i === state.stageIndex && state.mode === "playing");

      ctx.beginPath();
      ctx.arc(node.x, node.y, node.r, 0, Math.PI * 2);
      ctx.fillStyle = isCompleted
        ? "rgba(34, 255, 136, 0.22)"
        : isSelected
          ? "rgba(0, 240, 255, 0.22)"
          : "#0b1424";
      ctx.fill();
      ctx.lineWidth = isSelected ? 3 : 2.5;
      ctx.strokeStyle = isCompleted ? "#22ff88" : isSelected ? "#00f0ff" : "#24406b";
      ctx.stroke();

      ctx.fillStyle = isCompleted ? "#22ff88" : isSelected ? "#00f0ff" : "#6f88ad";
      ctx.font = "bold 13px Consolas, monospace";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(isCompleted ? "OK" : `0${i + 1}`, node.x, node.y);
    }
  }

  function drawDiagnosticPanel() {
    const px = 75;
    const py = 128;
    const pw = W - 150;
    const ph = 180;

    ctx.fillStyle = "rgba(10, 19, 34, 0.92)";
    ctx.strokeStyle = state.mode === "lost" ? "#ff3b6b" : state.mode === "won" ? "#22ff88" : "#1f406e";
    ctx.lineWidth = 2;
    ctx.fillRect(px, py, pw, ph);
    ctx.strokeRect(px, py, pw, ph);

    ctx.textAlign = "left";
    ctx.textBaseline = "top";

    if (state.mode === "playing") {
      const stage = STAGES[state.stageIndex];
      ctx.fillStyle = "#ffb800";
      ctx.font = "bold 13px Consolas, monospace";
      ctx.fillText(`ACTIVE FAULT // ${stage.subsystem}  |  ${stage.prereq}  ->  RESTORES: ${stage.restoresService}`, px + 24, py + 20);

      ctx.fillStyle = "#d8e8ff";
      ctx.font = "bold 20px Consolas, monospace";
      ctx.fillText(stage.symptom, px + 24, py + 52);

      ctx.fillStyle = "#6f88ad";
      ctx.font = "14px Consolas, monospace";
      ctx.fillText(state.statusText, px + 24, py + 95);

      // Watchdog timer bar (inactive during tutorial)
      const barW = pw - 48;
      const ratio = stage.isTutorial ? 1 : Math.max(0, state.timeLeft / state.maxTime);
      ctx.fillStyle = "#060b14";
      ctx.fillRect(px + 24, py + 134, barW, 14);
      ctx.fillStyle = stage.isTutorial ? "#22ff88" : ratio > 0.35 ? "#00f0ff" : "#ff3b6b";
      ctx.fillRect(px + 24, py + 134, barW * ratio, 14);
      ctx.strokeStyle = "#1b3358";
      ctx.strokeRect(px + 24, py + 134, barW, 14);
    } else if (state.mode === "won" || state.mode === "lost") {
      const won = state.mode === "won";
      ctx.fillStyle = won ? "#22ff88" : "#ff3b6b";
      ctx.font = "bold 26px Consolas, monospace";
      ctx.fillText(won ? "RECOVERY COMPLETE // SYSTEM ONLINE" : "CRITICAL FAILURE // KERNEL HALTED", px + 24, py + 32);

      ctx.fillStyle = "#d8e8ff";
      ctx.font = "16px Consolas, monospace";
      ctx.fillText(`FINAL SCORE: ${state.score}   |   INTEGRITY: ${Math.round(state.integrity)}%`, px + 24, py + 82);

      ctx.fillStyle = "#00f0ff";
      ctx.font = "bold 15px Consolas, monospace";
      ctx.fillText("CLICK ANYWHERE OR PRESS [R] TO REBOOT RECOVERY", px + 24, py + 126);
    }
  }

  function drawOptionCards() {
    if (state.mode !== "playing") return;
    const stage = STAGES[state.stageIndex];

    state.cards.forEach((card, idx) => {
      const opt = stage.options[idx];
      const hovered = state.hoverCard === idx;
      const isCompleted = card.state === "completed";
      const isSelected = card.state === "selected";

      ctx.fillStyle = isCompleted
        ? "rgba(34, 255, 136, 0.18)"
        : isSelected
          ? "rgba(255, 59, 107, 0.18)"
          : hovered
            ? "rgba(0, 240, 255, 0.14)"
            : "rgba(12, 21, 38, 0.94)";
      ctx.strokeStyle = isCompleted
        ? "#22ff88"
        : isSelected
          ? "#ff3b6b"
          : hovered
            ? "#00f0ff"
            : "#1b3358";
      ctx.lineWidth = isCompleted || isSelected || hovered ? 2.5 : 1.5;
      ctx.fillRect(card.x, card.y, card.w, card.h);
      ctx.strokeRect(card.x, card.y, card.w, card.h);

      ctx.textAlign = "left";
      ctx.textBaseline = "top";
      ctx.fillStyle = "#00f0ff";
      ctx.font = "bold 12px Consolas, monospace";
      ctx.fillText(`STEP [${idx + 1}]`, card.x + 16, card.y + 16);

      ctx.fillStyle = "#d8e8ff";
      ctx.font = "bold 15px Consolas, monospace";
      ctx.fillText(opt.label, card.x + 16, card.y + 44);

      ctx.fillStyle = "#6f88ad";
      ctx.font = "12px Consolas, monospace";
      ctx.fillText(`> ${opt.cmd}`, card.x + 16, card.y + 84);

      if (stage.isTutorial && !state.tutorialHintDone && opt.correct) {
        ctx.fillStyle = "#22ff88";
        ctx.font = "bold 11px Consolas, monospace";
        ctx.fillText("HINT: CLICK HERE OR PRESS [1]", card.x + 16, card.y + 106);
      }
    });
  }

  function render() {
    drawGrid();
    drawPipelineNodes();
    drawDiagnosticPanel();
    drawOptionCards();

    if (state.flashTimer > 0) {
      ctx.fillStyle = state.flashColor;
      ctx.globalAlpha = state.flashTimer * 0.35;
      ctx.fillRect(0, 0, W, H);
      ctx.globalAlpha = 1;
    }
  }

  let lastTime = performance.now();
  function loop(now) {
    const dt = Math.min(0.05, (now - lastTime) / 1000);
    lastTime = now;

    update(dt);
    render();
    requestAnimationFrame(loop);
  }

  initBackgroundEntities();
  layoutNodes();
  layoutCards();
  resetInteractiveObjects();
  updateHud();
  requestAnimationFrame(loop);
})();
