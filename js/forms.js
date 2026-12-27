import { APP_CONFIG, DEFAULT_SEASON_CONFIG, escapeHtml } from './config.js';
import { State } from './state.js';
import { sbClient } from './api.js';
import { showToast, switchView } from './ui.js';
import { setSyncState, checkConnection } from './auth.js';
import { refreshApplicationData, getTeamNameFromRoster, updateNextTeamBanner, renderActiveAssignments } from './app.js';

function getActiveConfig() {
    return State.seasonConfig || DEFAULT_SEASON_CONFIG;
}

export function renderDynamicMatchForm(config) {
    const cfg = config || getActiveConfig();
    const container = document.getElementById('dynamic-match-fields');
    if (!container) return;

    const pieces = Array.isArray(cfg.gamePieces) ? cfg.gamePieces : [];
    const endgameOpts = Array.isArray(cfg.endgame?.options) ? cfg.endgame.options : [];
    const rpList = Array.isArray(cfg.rankingPoints) ? cfg.rankingPoints : [];

    const renderPhaseCounters = (phase, title) => {
        const cards = [];
        pieces.forEach(piece => {
            (piece.locations || []).forEach(loc => {
                const ptsPerUnit = phase === 'auton' ? (Number(loc.autonPts) || 0) : (Number(loc.teleopPts) || 0);
                const inputId = `m-dyn-${phase}-${escapeHtml(piece.id)}-${escapeHtml(loc.id)}`;
                cards.push(`
                    <div class="dyn-counter-card">
                        <div class="dyn-counter-header">
                            <span class="dyn-counter-title">${escapeHtml(piece.label)} — ${escapeHtml(loc.label)}</span>
                            <span class="dyn-counter-pts">${ptsPerUnit} pts ea</span>
                        </div>
                        <div class="dyn-counter-controls">
                            <button type="button" class="dyn-counter-btn minus" onclick="adjustMatchCounter('${phase}', '${escapeHtml(piece.id)}', '${escapeHtml(loc.id)}', -1)" aria-label="Decrease ${escapeHtml(piece.label)} ${escapeHtml(loc.label)}">-</button>
                            <input type="number" min="0" value="0" class="dyn-counter-input" id="${inputId}" data-phase="${phase}" data-piece="${escapeHtml(piece.id)}" data-loc="${escapeHtml(loc.id)}" oninput="updateMatchScorePreview()">
                            <button type="button" class="dyn-counter-btn plus" onclick="adjustMatchCounter('${phase}', '${escapeHtml(piece.id)}', '${escapeHtml(loc.id)}', 1)" aria-label="Increase ${escapeHtml(piece.label)} ${escapeHtml(loc.label)}">+</button>
                        </div>
                    </div>
                `);
            });
        });

        if (cards.length === 0) {
            return `
                <div class="form-section-header">${title}</div>
                <div style="color:var(--text-muted); font-size:0.9rem; font-style:italic; margin-bottom:15px;">No scoring locations configured for this season.</div>
            `;
        }

        return `
            <div class="form-section-header">${title}</div>
            <div class="dyn-counter-grid">${cards.join('')}</div>
        `;
    };

    const endgameHTML = endgameOpts.length > 0 ? `
        <div class="form-section-header">${escapeHtml(cfg.endgame?.label || 'Endgame')}</div>
        <div style="display:flex; flex-direction:column; gap:8px; margin-bottom:15px;">
            <label for="m-dyn-endgame">${escapeHtml(cfg.endgame?.label || 'Endgame Result')}</label>
            <select id="m-dyn-endgame" onchange="updateMatchScorePreview()">
                ${endgameOpts.map(opt => `
                    <option value="${escapeHtml(opt.id)}">${escapeHtml(opt.label)} (${Number(opt.pts) || 0} pts)</option>
                `).join('')}
            </select>
        </div>
    ` : '';

    const rpHTML = rpList.length > 0 ? `
        <div class="form-section-header">RANKING POINTS</div>
        <div class="tag-grid" style="margin-bottom:20px;">
            ${rpList.map(rp => `
                <div class="tag-checkbox-wrapper">
                    <input type="checkbox" class="dyn-rp-checkbox" id="m-dyn-rp-${escapeHtml(rp.id)}" data-rp-id="${escapeHtml(rp.id)}">
                    <label for="m-dyn-rp-${escapeHtml(rp.id)}">${escapeHtml(rp.label)}</label>
                </div>
            `).join('')}
        </div>
    ` : '';

    container.innerHTML = `
        <div class="dyn-season-banner">
            <div>
                <div style="font-size:0.75rem; color:var(--text-muted); font-weight:900; text-transform:uppercase; letter-spacing:1.5px;">ACTIVE SEASON SCHEMA</div>
                <div style="font-weight:950; font-size:1.1rem; color:var(--text-white);">${escapeHtml(cfg.season)} — ${escapeHtml(cfg.gameName)}</div>
            </div>
            <div class="dyn-score-preview">
                <span class="dyn-score-chip">AUTO: <strong id="m-preview-auto">0</strong></span>
                <span class="dyn-score-chip">TELEOP: <strong id="m-preview-teleop">0</strong></span>
                <span class="dyn-score-chip">ENDGAME: <strong id="m-preview-endgame">0</strong></span>
                <span class="dyn-score-chip">TOTAL: <strong id="m-preview-total">0</strong></span>
            </div>
        </div>
        ${renderPhaseCounters('auton', 'AUTON SCORING')}
        ${renderPhaseCounters('teleop', 'TELEOP SCORING')}
        ${endgameHTML}
        ${rpHTML}
    `;

    updateMatchScorePreview();
}

export function adjustMatchCounter(phase, pieceId, locId, delta) {
    const input = document.getElementById(`m-dyn-${phase}-${pieceId}-${locId}`);
    if (!input) return;
    const current = parseInt(input.value, 10) || 0;
    input.value = String(Math.max(0, current + delta));
    updateMatchScorePreview();
}

export function updateMatchScorePreview() {
    const cfg = getActiveConfig();
    let autoPts = 0;
    let teleopPts = 0;

    (cfg.gamePieces || []).forEach(piece => {
        (piece.locations || []).forEach(loc => {
            const aEl = document.getElementById(`m-dyn-auton-${piece.id}-${loc.id}`);
            const tEl = document.getElementById(`m-dyn-teleop-${piece.id}-${loc.id}`);
            const aVal = Math.max(0, parseInt(aEl?.value, 10) || 0);
            const tVal = Math.max(0, parseInt(tEl?.value, 10) || 0);
            autoPts += aVal * (Number(loc.autonPts) || 0);
            teleopPts += tVal * (Number(loc.teleopPts) || 0);
        });
    });

    let endgamePts = 0;
    const endgameEl = document.getElementById('m-dyn-endgame');
    if (endgameEl && cfg.endgame?.options?.length) {
        const opt = cfg.endgame.options.find(o => o.id === endgameEl.value);
        if (opt) endgamePts = Number(opt.pts) || 0;
    }

    const total = autoPts + teleopPts + endgamePts;
    const setEl = (id, val) => {
        const el = document.getElementById(id);
        if (el) el.innerText = String(val);
    };
    setEl('m-preview-auto', autoPts);
    setEl('m-preview-teleop', teleopPts);
    setEl('m-preview-endgame', endgamePts);
    setEl('m-preview-total', total);
}

export function renderDynamicPitFields(config) {
    const cfg = config || getActiveConfig();
    const container = document.getElementById('dynamic-pit-fields');
    if (!container) return;

    const fields = Array.isArray(cfg.pitFields) ? cfg.pitFields : [];
    if (fields.length === 0) {
        container.innerHTML = `<div style="color:var(--text-muted); font-size:0.9rem; font-style:italic;">No custom pit fields configured for ${escapeHtml(cfg.season)}.</div>`;
        return;
    }

    container.innerHTML = `
        <div class="dyn-pit-grid">
            ${fields.map(field => {
                const inputId = `pit-dyn-${escapeHtml(field.id)}`;
                const labelText = escapeHtml(field.label);
                const placeholder = escapeHtml(field.placeholder || '');
                const defaultVal = field.default !== undefined && field.default !== null ? escapeHtml(field.default) : '';

                if (field.type === 'number') {
                    return `
                        <div class="dyn-pit-field">
                            <label for="${inputId}">${labelText}</label>
                            <input type="number" id="${inputId}" data-pit-id="${escapeHtml(field.id)}" value="${defaultVal}" placeholder="${placeholder}">
                        </div>
                    `;
                }

                if (field.type === 'textarea') {
                    return `
                        <div class="dyn-pit-field" style="grid-column: 1 / -1;">
                            <label for="${inputId}">${labelText}</label>
                            <textarea id="${inputId}" data-pit-id="${escapeHtml(field.id)}" rows="2" placeholder="${placeholder}">${defaultVal}</textarea>
                        </div>
                    `;
                }

                if (field.type === 'select' && Array.isArray(field.options)) {
                    return `
                        <div class="dyn-pit-field">
                            <label for="${inputId}">${labelText}</label>
                            <select id="${inputId}" data-pit-id="${escapeHtml(field.id)}">
                                ${field.options.map(opt => `<option value="${escapeHtml(opt)}" ${String(opt) === String(field.default) ? 'selected' : ''}>${escapeHtml(opt)}</option>`).join('')}
                            </select>
                        </div>
                    `;
                }

                if (field.type === 'checkbox') {
                    const checkedAttr = field.default === true || field.default === 'true' ? 'checked' : '';
                    return `
                        <div class="tag-checkbox-wrapper">
                            <input type="checkbox" id="${inputId}" data-pit-id="${escapeHtml(field.id)}" ${checkedAttr}>
                            <label for="${inputId}">${labelText}</label>
                        </div>
                    `;
                }

                return `
                    <div class="dyn-pit-field">
                        <label for="${inputId}">${labelText}</label>
                        <input type="text" id="${inputId}" data-pit-id="${escapeHtml(field.id)}" value="${defaultVal}" placeholder="${placeholder}">
                    </div>
                `;
            }).join('')}
        </div>
    `;
}

export function getPitFormData() {
    const cfg = getActiveConfig();
    const custom_data = {};

    (cfg.pitFields || []).forEach(field => {
        const el = document.getElementById(`pit-dyn-${field.id}`);
        if (!el) return;
        if (field.type === 'number') {
            custom_data[field.id] = el.value === '' ? (Number(field.default) || 0) : Number(el.value);
        } else if (field.type === 'checkbox') {
            custom_data[field.id] = Boolean(el.checked);
        } else {
            custom_data[field.id] = el.value;
        }
    });

    const teamNumRaw = document.getElementById('f-team').value;

    return {
        payload_type: 'pit',
        season: cfg.season || parseInt(APP_CONFIG.defaultEventYear, 10) || 2026,
        team_number: parseInt(teamNumRaw, 10) || teamNumRaw,
        event_key: State.activeEventKey,
        team_nickname: document.getElementById('f-nickname').value,
        team_name: document.getElementById('f-teamname').value,
        scouter_initials: document.getElementById('f-initials').value,

        tag_static_auton: document.getElementById('tag-static-auton').checked,
        tag_center_half: document.getElementById('tag-center-half').checked,
        tag_center_full: document.getElementById('tag-center-full').checked,
        tag_feeder_human: document.getElementById('tag-feeder-human').checked,
        tag_feeder_floor: document.getElementById('tag-feeder-floor').checked,
        isKitbot: document.getElementById('m-is-Kitbot').checked,

        drivetrain: document.getElementById('f-drive').value,
        drive_motor: document.getElementById('f-motor').value,
        intake_loc: document.getElementById('f-intake').value,
        auton_start_pos: document.getElementById('f-auton-start-pos').value,

        proud_features: document.getElementById('f-proud').value,
        strategic_pitch: document.getElementById('f-pitch').value,
        vulnerabilities: document.getElementById('f-vulnerabilities').value,
        custom_data,
        scouter_name: State.currentUser,
        created_at: new Date().toISOString(),
        image_base64: document.getElementById('f-photo-base64').value
    };
}

export function saveDraft(type) {
    if (type === 'pit') {
        const draftData = getPitFormData();
        draftData.is_draft = true;
        saveToOfflineQueue(draftData);
        showToast("Pit Draft saved locally.");
    } else if (type === 'match') {
        const draftData = getMatchFormData();
        saveToOfflineQueue(draftData);
        showToast("Evaluation Draft saved locally.");
        resetMatchForm();
        switchView('view-tasks');
    }
}

export function handlePitTeamInput(rawValue) {
    const name = getTeamNameFromRoster(rawValue);
    const teamNameInput = document.getElementById('f-teamname');
    if (teamNameInput) {
        if (name && (!teamNameInput.value.trim() || teamNameInput.dataset.autofilled === 'true')) {
            teamNameInput.value = name;
            teamNameInput.dataset.autofilled = 'true';
        } else if (!name && teamNameInput.dataset.autofilled === 'true') {
            teamNameInput.value = '';
            teamNameInput.dataset.autofilled = '';
        }
    }
    const num = parseInt(rawValue, 10);
    const noticeEl = document.getElementById('pit-rescout-notice');
    const pendingRescout = !isNaN(num) ? State.pendingRescoutTeams?.[num] : null;
    if (noticeEl) {
        if (pendingRescout) {
            noticeEl.classList.remove('hidden');
            noticeEl.innerHTML = `🔄 RESCOUTING TEAM ${num}${name ? ' (' + escapeHtml(name) + ')' : ''}${pendingRescout.reason ? ' — Reason: ' + escapeHtml(pendingRescout.reason) : ''}`;
        } else {
            noticeEl.classList.add('hidden');
            noticeEl.innerText = '';
        }
    }
    updateNextTeamBanner();
}

export function handleMatchTeamInput(rawValue) {
    const previewEl = document.getElementById('m-team-name-preview');
    if (!previewEl) return;
    const num = parseInt(rawValue, 10);
    if (isNaN(num)) {
        previewEl.innerText = '';
        return;
    }
    const name = getTeamNameFromRoster(num);
    previewEl.innerText = name ? `Team ${num} — ${name}` : '';
}

export async function handleScoutSubmit(event) {
    event.preventDefault();
    const submitBtn = document.getElementById('sub-btn');
    const payload = getPitFormData();

    if (!State.isOnline) {
        saveToOfflineQueue(payload);
        showToast("Report saved to device memory.");
        event.target.reset();
        const teamNameEl = document.getElementById('f-teamname');
        if (teamNameEl) teamNameEl.dataset.autofilled = '';
        document.getElementById('pit-rescout-notice')?.classList.add('hidden');
        renderDynamicPitFields(getActiveConfig());
        document.getElementById('f-photo-base64').value = "";
        await renderActiveAssignments();
        switchView('view-tasks');
        return;
    }

    submitBtn.innerText = "SUBMITTING...";
    submitBtn.disabled = true;
    setSyncState(true);

    try {
        await processPayloadUpload(payload);
        showToast("Report submitted successfully.");
    } catch (err) {
        showToast(`Submission error: ${err.message}`);
        saveToOfflineQueue(payload);
    } finally {
        setSyncState(false);
        submitBtn.innerText = "SUBMIT PIT REPORT";
        submitBtn.disabled = false;
        event.target.reset();
        const teamNameEl = document.getElementById('f-teamname');
        if (teamNameEl) teamNameEl.dataset.autofilled = '';
        document.getElementById('pit-rescout-notice')?.classList.add('hidden');
        renderDynamicPitFields(getActiveConfig());
        document.getElementById('f-photo-base64').value = "";
        document.getElementById('robot-photo-preview').classList.add('hidden');
        document.getElementById('img-placeholder').classList.remove('hidden');
        await refreshApplicationData();
        switchView('view-tasks');
    }
}

export function getMatchFormData() {
    const cfg = getActiveConfig();

    let prefix = "";
    if (document.getElementById('m-played-defense').checked) prefix += "[PLAYED DEFENSE] ";
    if (document.getElementById('m-was-defended').checked) prefix += "[WAS DEFENDED] ";
    const rawNotes = document.getElementById('m-notes').value;
    const finalNotes = prefix + rawNotes;

    const auton_data = {};
    const teleop_data = {};
    let auto_points = 0;
    let teleop_points = 0;

    (cfg.gamePieces || []).forEach(piece => {
        auton_data[piece.id] = {};
        teleop_data[piece.id] = {};

        (piece.locations || []).forEach(loc => {
            const aEl = document.getElementById(`m-dyn-auton-${piece.id}-${loc.id}`);
            const aCount = Math.max(0, parseInt(aEl?.value, 10) || 0);
            auton_data[piece.id][loc.id] = aCount;
            auto_points += aCount * (Number(loc.autonPts) || 0);

            const tEl = document.getElementById(`m-dyn-teleop-${piece.id}-${loc.id}`);
            const tCount = Math.max(0, parseInt(tEl?.value, 10) || 0);
            teleop_data[piece.id][loc.id] = tCount;
            teleop_points += tCount * (Number(loc.teleopPts) || 0);
        });
    });

    let endgame_points = 0;
    let endgame_status = 'None';
    let endgame_data = {};
    const endgameEl = document.getElementById('m-dyn-endgame');
    if (endgameEl && cfg.endgame?.options?.length) {
        const selectedOpt = cfg.endgame.options.find(opt => opt.id === endgameEl.value) || cfg.endgame.options[0];
        if (selectedOpt) {
            endgame_points = Number(selectedOpt.pts) || 0;
            endgame_status = selectedOpt.label;
            endgame_data = {
                id: selectedOpt.id,
                label: selectedOpt.label,
                pts: endgame_points
            };
        }
    }

    const rp_flags = {};
    (cfg.rankingPoints || []).forEach(rp => {
        const rpEl = document.getElementById(`m-dyn-rp-${rp.id}`);
        rp_flags[rp.id] = Boolean(rpEl?.checked);
    });

    const teamNumRaw = document.getElementById('m-team').value;

    return {
        payload_type: 'match',
        season: cfg.season || parseInt(APP_CONFIG.defaultEventYear, 10) || 2026,
        event_key: State.activeEventKey,
        match_number: document.getElementById('m-match').value.trim(),
        team_number: parseInt(teamNumRaw, 10) || teamNumRaw,
        scouter_name: State.currentUser,
        auto_points,
        teleop_points,
        endgame_points,
        endgame_status,
        auton_data,
        teleop_data,
        endgame_data,
        rp_flags,
        driver_skill: parseInt(document.getElementById('m-driver-skill').value, 10) || 3,
        broke_down: document.getElementById('m-broke-down').checked,
        notes: finalNotes,
        created_at: new Date().toISOString()
    };
}

export function resetMatchForm() {
    document.getElementById('m-match').value = "";
    document.getElementById('m-team').value = "";
    const previewEl = document.getElementById('m-team-name-preview');
    if (previewEl) previewEl.innerText = "";
    document.getElementById('m-driver-skill').value = "3";
    document.getElementById('m-broke-down').checked = false;
    document.getElementById('m-played-defense').checked = false;
    document.getElementById('m-was-defended').checked = false;
    document.getElementById('m-notes').value = "";

    document.querySelectorAll('#dynamic-match-fields .dyn-counter-input').forEach(input => {
        input.value = "0";
    });
    const endgameEl = document.getElementById('m-dyn-endgame');
    if (endgameEl && endgameEl.options.length > 0) {
        endgameEl.selectedIndex = 0;
    }
    document.querySelectorAll('#dynamic-match-fields .dyn-rp-checkbox').forEach(cb => {
        cb.checked = false;
    });

    updateMatchScorePreview();
}

export async function handleMatchScoutSubmit() {
    const submitBtn = document.getElementById('sub-match-btn');
    const payload = getMatchFormData();

    if (!payload.match_number || !payload.team_number) return showToast("Match Number and Team Number are required.");

    if (!State.isOnline) {
        saveToOfflineQueue(payload);
        showToast("Evaluation saved to device memory.");
        resetMatchForm();
        switchView('view-tasks');
        return;
    }

    submitBtn.innerText = "SUBMITTING...";
    submitBtn.disabled = true;
    setSyncState(true);

    try {
        await processPayloadUpload(payload);
        showToast("Evaluation submitted successfully.");
    } catch (err) {
        showToast(`Submission error: ${err.message}`);
        saveToOfflineQueue(payload);
    } finally {
        setSyncState(false);
        submitBtn.innerText = "SUBMIT EVALUATION";
        submitBtn.disabled = false;
        resetMatchForm();
        refreshApplicationData();
        switchView('view-tasks');
    }
}

export function compressImage(file, callback) {
    const reader = new FileReader();
    reader.onload = function (event) {
        const img = new Image();
        img.onload = function () {
            const canvas = document.getElementById('compression-canvas');
            const MAX_WIDTH = 800;
            const MAX_HEIGHT = 800;
            let width = img.width;
            let height = img.height;

            if (width > height) {
                if (width > MAX_WIDTH) { height *= MAX_WIDTH / width; width = MAX_WIDTH; }
            } else {
                if (height > MAX_HEIGHT) { width *= MAX_HEIGHT / height; height = MAX_HEIGHT; }
            }

            canvas.width = width;
            canvas.height = height;
            const ctx = canvas.getContext('2d');
            ctx.drawImage(img, 0, 0, width, height);
            const dataUrl = canvas.toDataURL('image/jpeg', 0.7);
            callback(dataUrl);
        }
        img.src = event.target.result;
    }
    reader.readAsDataURL(file);
}

export function previewRobotImage(input) {
    if (input.files && input.files[0]) {
        compressImage(input.files[0], (base64) => {
            const preview = document.getElementById('robot-photo-preview');
            preview.src = base64;
            preview.classList.remove('hidden');
            document.getElementById('img-placeholder').classList.add('hidden');
            document.getElementById('f-photo-base64').value = base64;
            showToast("Photo Uploaded!")
        });
    }
}

export function saveToOfflineQueue(data) {
    let queue = JSON.parse(localStorage.getItem('wobot_offline_queue') || '[]');
    queue.push(data);
    localStorage.setItem('wobot_offline_queue', JSON.stringify(queue));
    checkConnection();
}

export function dataURItoBlob(dataURI) {
    var byteString = atob(dataURI.split(',')[1]);
    var mimeString = dataURI.split(',')[0].split(':')[1].split(';')[0];
    var ab = new ArrayBuffer(byteString.length);
    var ia = new Uint8Array(ab);
    for (var i = 0; i < byteString.length; i++) { ia[i] = byteString.charCodeAt(i); }
    return new Blob([ab], { type: mimeString });
}

export async function processPayloadUpload(payload) {
    let table = payload.payload_type === 'match' ? 'match_scouting' : 'pit_scouting';
    let dataToInsert = { ...payload };
    delete dataToInsert.payload_type;
    delete dataToInsert.is_draft;

    if (dataToInsert.image_base64) {
        const blob = dataURItoBlob(dataToInsert.image_base64);
        const storagePath = `robot-photos/frc${dataToInsert.team_number}_${dataToInsert.event_key}_${Date.now()}.jpg`;
        const { error: uploadError } = await sbClient.storage.from('scouting-data').upload(storagePath, blob, { contentType: 'image/jpeg' });
        if (!uploadError) dataToInsert.image_url = sbClient.storage.from('scouting-data').getPublicUrl(storagePath).data.publicUrl;
    }
    delete dataToInsert.image_base64;

    const { error: dbError } = await sbClient.from(table).insert([dataToInsert]);
    if (dbError) throw dbError;

    if (table === 'pit_scouting') {
        const teamNum = parseInt(dataToInsert.team_number, 10);
        await sbClient.from('scout_assignments')
            .update({ completed: true })
            .eq('scouter_email', dataToInsert.scouter_name)
            .eq('team_number', teamNum)
            .eq('event_key', dataToInsert.event_key);

        // Also clear any open rescout assignments or urgent_scout tasks for this team
        await sbClient.from('scout_assignments')
            .update({ completed: true })
            .eq('team_number', teamNum)
            .eq('event_key', dataToInsert.event_key)
            .eq('is_rescout', true)
            .eq('completed', false);

        await sbClient.from('admin_messages')
            .update({
                status: 'completed',
                completed_by: dataToInsert.scouter_name,
                completed_at: new Date().toISOString()
            })
            .eq('event_key', dataToInsert.event_key)
            .eq('msg_type', 'urgent_scout')
            .eq('team_number', teamNum)
            .eq('status', 'active');
    }
}

export async function uploadOfflineData() {
    if (!State.isOnline) return showToast("Waiting for internet connection.");
    let queue = JSON.parse(localStorage.getItem('wobot_offline_queue') || '[]');
    if (queue.length === 0) return showToast("No offline data to upload.");

    setSyncState(true);
    try {
        for (let i = 0; i < queue.length; i++) {
            await processPayloadUpload(queue[i]);
        }
        localStorage.removeItem('wobot_offline_queue');
        showToast("Upload successful.");
        await refreshApplicationData();
        checkConnection();
    } catch (err) {
        showToast(`Upload error: ${err.message}`);
    } finally {
        setSyncState(false);
    }
}

export function startDictation() {
    if (!('webkitSpeechRecognition' in window)) {
        return showToast("Speech recognition is not supported in this browser. Try Chrome or Safari.");
    }

    const btn = document.getElementById('dictate-btn');
    if (btn.innerText.includes("Listening")) return;

    const recognition = new webkitSpeechRecognition();
    recognition.continuous = false;
    recognition.interimResults = false;
    recognition.lang = 'en-US';

    recognition.start();
    btn.innerText = "🔴 Listening...";
    btn.style.color = "var(--primary-color)";

    recognition.onresult = function (e) {
        const noteBox = document.getElementById('m-notes');
        const transcript = e.results[0][0].transcript;
        noteBox.value += (noteBox.value ? " " : "") + transcript;
        resetDictationBtn(btn);
    };

    recognition.onerror = function () {
        resetDictationBtn(btn);
        showToast("Dictation error or microphone blocked.");
    }

    recognition.onend = function () {
        resetDictationBtn(btn);
    }
}

export function resetDictationBtn(btn) {
    btn.innerText = "🎤 Dictate Notes";
    btn.style.color = "var(--text-white)";
}
