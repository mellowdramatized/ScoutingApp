import { STRATEGIC_TAGS, DEFAULT_SEASON_CONFIG, escapeHtml, calculateMatchPointsFromConfig } from './config.js';
import { State } from './state.js';
import { sbClient, apiFetchTBA } from './api.js';
import { showToast, switchView, switchDetailTab } from './ui.js';
import { openMatchVideo } from './schedule.js';

function getActiveConfig() {
    return State.seasonConfig || DEFAULT_SEASON_CONFIG;
}

function buildDynamicRosterColumns(cfg) {
    const columns = [
        { formatter: "responsiveCollapse", width: 30, minWidth: 30, hozAlign: "center", resizable: false, headerSort: false },
        {
            title: "AVATAR",
            field: "team_number",
            width: 70,
            hozAlign: "center",
            responsive: 1,
            formatter: (cell) => {
                const yearPrefix = (State.activeEventKey && /^\d{4}/.test(State.activeEventKey))
                    ? State.activeEventKey.substring(0, 4)
                    : String(cfg.season || 2026);
                return `<img src="https://www.thebluealliance.com/avatar/${yearPrefix}/frc${cell.getValue()}.png" alt="Team Avatar" onerror="this.style.display='none'" style="height:30px;">`;
            }
        },
        { title: "TEAM", field: "team_number", headerFilter: "input", width: 80, sorter: "number", hozAlign: "center", responsive: 0 },
        {
            title: "TEAM / ROBOT",
            field: "team_nickname",
            headerFilter: "input",
            widthGrow: 2,
            responsive: 1,
            formatter: (cell) => {
                const data = cell.getData();
                const nickname = escapeHtml(data.team_nickname || '');
                const matches = State.wobotMatchData.filter(m => parseInt(m.team_number, 10) === parseInt(data.team_number, 10));
                const hasBrokeDown = matches.some(m => m.broke_down === true);
                const lowSkill = (data.match_count > 0) && (parseFloat(data.driver_skill) < 2.5);
                const isGlassCannon = parseFloat(data.statbotics_total_epa) > 30 && (lowSkill || hasBrokeDown);
                return isGlassCannon ? `${nickname} <span style="color:var(--danger-color); font-weight:bold;">⚠️ GLASS CANNON</span>` : nickname;
            }
        },
        { title: "RANK", field: "rank", width: 70, hozAlign: "center", sorter: "number", responsive: 0 },
        {
            title: "TOTAL EPA",
            field: "statbotics_total_epa",
            width: 110,
            hozAlign: "center",
            sorter: "number",
            responsive: 2,
            formatter: (cell) => {
                const val = cell.getValue();
                if (val === undefined || val === null || val === "" || val == 0) return "-";
                const numVal = Number(val);
                const cls = numVal > 40 ? 'epa-high' : (numVal > 25 ? 'epa-mid' : 'epa-low');
                return `<span class="status-pill ${cls}">${numVal.toFixed(1)}</span>`;
            }
        },
        { title: "AUTO EPA", field: "statbotics_auto_epa", width: 100, hozAlign: "center", sorter: "number", responsive: 3 },
        {
            title: "WOBOT PTS",
            field: "avg_total_points",
            width: 105,
            hozAlign: "center",
            sorter: "number",
            responsive: 2,
            formatter: (cell) => {
                const data = cell.getData();
                if (!data.match_count) return "-";
                return `<strong style="color:var(--success-color);">${Number(cell.getValue() || 0).toFixed(1)}</strong>`;
            }
        },
        {
            title: "WOBOT AUTO",
            field: "avg_auto_points",
            width: 105,
            hozAlign: "center",
            sorter: "number",
            responsive: 3,
            formatter: (cell) => cell.getData().match_count ? Number(cell.getValue() || 0).toFixed(1) : "-"
        },
        {
            title: "WOBOT TELE",
            field: "avg_teleop_points",
            width: 105,
            hozAlign: "center",
            sorter: "number",
            responsive: 3,
            formatter: (cell) => cell.getData().match_count ? Number(cell.getValue() || 0).toFixed(1) : "-"
        }
    ];

    // Dynamic per-gamePiece + location average columns
    (cfg.gamePieces || []).forEach(piece => {
        (piece.locations || []).forEach(loc => {
            const locSuffix = (piece.locations || []).length > 1 ? ` (${loc.label.toUpperCase()})` : '';
            columns.push({
                title: `A: ${piece.label.toUpperCase()}${locSuffix}`,
                field: `avg_auton_${piece.id}_${loc.id}`,
                width: 105,
                hozAlign: "center",
                sorter: "number",
                responsive: 4,
                formatter: (cell) => cell.getData().match_count ? Number(cell.getValue() || 0).toFixed(1) : "-"
            });
            columns.push({
                title: `T: ${piece.label.toUpperCase()}${locSuffix}`,
                field: `avg_teleop_${piece.id}_${loc.id}`,
                width: 105,
                hozAlign: "center",
                sorter: "number",
                responsive: 4,
                formatter: (cell) => cell.getData().match_count ? Number(cell.getValue() || 0).toFixed(1) : "-"
            });
        });
    });

    // Dynamic Endgame column
    columns.push({
        title: (cfg.endgame?.label || "ENDGAME").toUpperCase(),
        field: "top_endgame",
        width: 115,
        hozAlign: "center",
        responsive: 4,
        formatter: (cell) => {
            const val = cell.getValue();
            return val && val !== 'Unknown' ? escapeHtml(val) : '-';
        }
    });

    // Dynamic Pit custom fields
    (cfg.pitFields || []).forEach(field => {
        columns.push({
            title: field.label.toUpperCase(),
            field: `pit_custom_${field.id}`,
            width: 120,
            hozAlign: "center",
            sorter: field.type === 'number' ? "number" : "string",
            responsive: 5,
            formatter: (cell) => {
                const val = cell.getValue();
                if (val === undefined || val === null || val === "") return "-";
                if (typeof val === 'boolean') return val ? '✓' : '✗';
                return escapeHtml(String(val));
            }
        });
    });

    columns.push(
        { title: "DONE", field: "id", hozAlign: "center", width: 70, responsive: 2, formatter: "tickCross" },
        { title: "IS KITBOT", field: "isKitbot", hozAlign: "center", width: 95, responsive: 3, formatter: "tickCross" }
    );

    return columns;
}

export function renderMasterRoster() {
    const cfg = getActiveConfig();
    if (State.mainTableInstance) State.mainTableInstance.destroy();
    State.mainTableInstance = new Tabulator("#main-table", {
        data: State.globalDataCache,
        layout: "fitColumns",
        responsiveLayout: "collapse",
        responsiveLayoutCollapseStartOpen: false,
        pagination: "local",
        paginationSize: 24,
        columns: buildDynamicRosterColumns(cfg)
    });
    State.mainTableInstance.on("rowClick", (e, row) => launchDrillDownProfile(row.getData()));
}

export function downloadRosterCSV() {
    if (State.mainTableInstance) {
        State.mainTableInstance.download("csv", `WOBOT_Roster_${State.activeEventKey}.csv`);
        showToast("Roster CSV downloaded.");
    } else {
        exportMergedStatboticsData();
    }
}

export function saveStrategistNote() {
    if (!State.activeProfileTeam) return;
    const input = document.getElementById('strategist-notes-input');
    if (!input) return;
    localStorage.setItem(`wobot_note_${State.activeEventKey}_${State.activeProfileTeam}`, input.value);
    showToast("Strategist override saved.");
}

export function rescoutCurrentProfileTeam() {
    if (!State.activeProfileTeam) return;
    const pendingRescout = State.pendingRescoutTeams?.[parseInt(State.activeProfileTeam, 10)];
    window.launchScoutingSession(State.activeProfileTeam, {
        isRescout: true,
        reason: pendingRescout?.reason || 'Rescout initiated from Team Profile'
    });
}

export async function launchDrillDownProfile(teamData) {
    if (!teamData) return;
    const cfg = getActiveConfig();

    if (!State.returnViewOverride) {
        State.returnViewOverride = State.currentNavContext;
        if (State.currentNavContext === 'view-compare') {
            const sbList = document.getElementById('compare-sidebar-list');
            State.returnScrollPos = sbList ? sbList.scrollTop : 0;
        } else {
            State.returnScrollPos = window.scrollY;
        }
    }

    State.activeProfileTeam = teamData.team_number;
    switchView('view-detail');
    switchDetailTab('overview');
    document.getElementById('detail-team-name').innerText = `TEAM ${teamData.team_number}: ${teamData.team_nickname ? teamData.team_nickname.toUpperCase() : 'UNKNOWN'}`;

    const assignRescoutBtn = document.getElementById('btn-detail-assign-rescout');
    if (assignRescoutBtn) {
        if (['strategist', 'drive_coach', 'admin', 'owner'].includes(State.currentUserRole)) {
            assignRescoutBtn.classList.remove('hidden');
        } else {
            assignRescoutBtn.classList.add('hidden');
        }
    }

    const mediaBox = document.getElementById('detail-image-box');
    mediaBox.innerHTML = teamData.image_url ? `<img src="${teamData.image_url}" class="robot-photo" alt="Robot Photo">` : `<div id="img-placeholder">NO PHOTO AVAILABLE</div>`;

    let pillsHTML = "";
    STRATEGIC_TAGS.forEach(tag => {
        if (teamData[tag.id] === true || teamData[tag.id] === "true") {
            pillsHTML += `<span class="stat-badge" style="border:1px solid ${tag.color}; color:${tag.color}; margin-right: 5px; margin-bottom: 5px;">${tag.label}</span>`;
        }
    });
    if (pillsHTML === "") pillsHTML = `<span style="color:var(--text-muted); font-size:0.85rem; font-style:italic;">No strategic tags recorded.</span>`;

    const dynamicPitHTML = (cfg.pitFields || []).map(field => {
        const rawVal = teamData[`pit_custom_${field.id}`] ?? teamData.custom_data?.[field.id] ?? teamData[field.id];
        const displayVal = (rawVal !== undefined && rawVal !== null && rawVal !== '') ? escapeHtml(String(rawVal)) : 'N/A';
        return `<div style="border-bottom:1px solid var(--border-grey); padding-bottom:10px; margin-bottom:10px;">${escapeHtml(field.label.toUpperCase())}: ${displayVal}</div>`;
    }).join('');

    // Preserve legacy 2026 top-level fields if present on older pit rows and not covered by pitFields
    const configuredIds = new Set((cfg.pitFields || []).map(f => f.id));
    const legacyExtras = [];
    if (!configuredIds.has('terrain_nav') && teamData.terrain_nav) {
        legacyExtras.push(`<div style="border-bottom:1px solid var(--border-grey); padding-bottom:10px; margin-bottom:10px;">TERRAIN NAV: ${escapeHtml(teamData.terrain_nav)}</div>`);
    }
    if (!configuredIds.has('max_climb') && teamData.max_climb) {
        legacyExtras.push(`<div style="border-bottom:1px solid var(--border-grey); padding-bottom:10px; margin-bottom:10px;">MAX CLIMB: ${escapeHtml(teamData.max_climb)} (${escapeHtml(teamData.climb_speed || 'N/A')})</div>`);
    }
    if (!configuredIds.has('auton_fuel') && teamData.auton_fuel !== undefined && teamData.auton_fuel !== null && teamData.auton_fuel !== 0) {
        legacyExtras.push(`<div style="border-bottom:1px solid var(--border-grey); padding-bottom:10px; margin-bottom:10px;">AUTON SCORED: ${escapeHtml(teamData.auton_fuel)}</div>`);
    }

    // Dynamic WOBOT Match Averages summary
    const pieceAvgRows = [];
    if (teamData.match_count > 0) {
        (cfg.gamePieces || []).forEach(piece => {
            (piece.locations || []).forEach(loc => {
                const aAvg = Number(teamData[`avg_auton_${piece.id}_${loc.id}`] || 0).toFixed(1);
                const tAvg = Number(teamData[`avg_teleop_${piece.id}_${loc.id}`] || 0).toFixed(1);
                pieceAvgRows.push(`<div>${escapeHtml(piece.label)} (${escapeHtml(loc.label)}): Auto <strong>${aAvg}</strong> | Teleop <strong>${tAvg}</strong></div>`);
            });
        });
    }

    const matchAvgSummaryHTML = teamData.match_count > 0 ? `
        <div style="margin-top: 15px; padding: 14px; background: var(--bg-black); border-radius: 10px; border: 1px solid var(--border-grey);">
            <div style="color:var(--success-color); font-size:0.85rem; letter-spacing:1.5px; margin-bottom:8px;">WOBOT MATCH AVERAGES (${teamData.match_count} MATCHES)</div>
            <div>TOTAL: <strong style="color:var(--accent-color);">${Number(teamData.avg_total_points || 0).toFixed(1)} PTS</strong> (Auto ${Number(teamData.avg_auto_points || 0).toFixed(1)} | Tele ${Number(teamData.avg_teleop_points || 0).toFixed(1)} | End ${Number(teamData.avg_endgame_points || 0).toFixed(1)})</div>
            ${pieceAvgRows.join('')}
            <div>${escapeHtml((cfg.endgame?.label || 'ENDGAME').toUpperCase())}: <strong>${escapeHtml(teamData.top_endgame || 'N/A')}</strong> | DRIVER: <strong>${teamData.driver_skill > 0 ? teamData.driver_skill.toFixed(1) + '/5' : 'N/A'}</strong></div>
        </div>
    ` : '';

    const rescoutInfo = State.pendingRescoutTeams?.[parseInt(teamData.team_number, 10)];
    const rescoutBannerHTML = rescoutInfo
        ? `<div class="pit-rescout-notice" style="margin-bottom:14px;">🔄 RESCOUT FLAGGED${rescoutInfo.reason ? ': ' + escapeHtml(rescoutInfo.reason) : ''}</div>`
        : '';

    document.getElementById('pit-stats-content').innerHTML = `
        ${rescoutBannerHTML}
        <div style="margin-bottom: 15px;">${pillsHTML}</div>
        <div style="border-bottom:1px solid var(--border-grey); padding-bottom:10px; margin-bottom:10px;">DRIVETRAIN: ${escapeHtml(teamData.drivetrain || 'N/A')} (${escapeHtml(teamData.drive_motor || 'N/A')})</div>
        <div style="border-bottom:1px solid var(--border-grey); padding-bottom:10px; margin-bottom:10px;">INTAKE: ${escapeHtml(teamData.intake_loc || 'N/A')}</div>
        <div style="border-bottom:1px solid var(--border-grey); padding-bottom:10px; margin-bottom:10px;">AUTON START: ${escapeHtml(teamData.auton_start_pos || 'N/A')}</div>
        ${dynamicPitHTML}
        ${legacyExtras.join('')}
        ${matchAvgSummaryHTML}
        <div style="font-size: 0.85rem; color: var(--text-muted); margin-top: 12px;">INSPECTED BY: ${escapeHtml(teamData.scouter_initials || 'Not Scouted Yet')}</div>
    `;

    const tbaLinkContainer = document.getElementById('TBA-team-link');
    if (tbaLinkContainer) {
        const year = (State.activeEventKey && /^\d{4}/.test(State.activeEventKey))
            ? State.activeEventKey.substring(0, 4)
            : (cfg.season || new Date().getFullYear());
        const tbaUrl = `https://www.thebluealliance.com/team/${teamData.team_number}/${year}`;
        tbaLinkContainer.innerHTML = `<a href="${tbaUrl}" target="_blank" style="color:var(--accent-color); font-weight:900; text-decoration:none; display:inline-block; margin-top:15px; padding: 10px 15px; background: var(--field-bg); border-radius: 8px; border: 1px solid var(--border-grey); transition: var(--transition-smooth);">View on The Blue Alliance 🔗</a>`;
    }

    document.getElementById('detail-notes-block').innerHTML = `<p><strong style="color:var(--primary-color);">PROUD FEATURES:</strong> ${escapeHtml(teamData.proud_features || 'N/A')}</p><p style="margin-top: 10px;"><strong style="color:var(--primary-color);">STRATEGIC PITCH:</strong> ${escapeHtml(teamData.strategic_pitch || 'N/A')}</p>`;
    document.getElementById('detail-vulnerabilities-block').innerText = teamData.vulnerabilities || "No vulnerabilities identified/recorded.";

    const savedNote = localStorage.getItem(`wobot_note_${State.activeEventKey}_${teamData.team_number}`);
    document.getElementById('strategist-notes-input').value = savedNote || '';

    const stData = State.statboticsCache[teamData.team_number];
    if (stData) {
        document.getElementById('detail-rank-val').innerText = `#${teamData.rank || '-'}`;
        document.getElementById('detail-expected-pts').innerHTML = `${Number(stData.epa_total || 0).toFixed(1)} <span style="font-size:1.2rem; color:var(--text-white);">PTS</span>`;
        document.getElementById('statbotics-team-content').innerHTML = `
            <div style="display: grid; grid-template-columns: 1fr 1fr; gap: 15px; margin-top: 15px;">
                <div style="background:var(--field-bg); padding: 15px; border-radius: 8px;">TOTAL EPA: <strong style="color:var(--admin-color);">${Number(stData.epa_total || 0).toFixed(1)}</strong></div>
                <div style="background:var(--field-bg); padding: 15px; border-radius: 8px;">AUTO EPA: <strong>${Number(stData.epa_auto || 0).toFixed(1)}</strong></div>
                <div style="background:var(--field-bg); padding: 15px; border-radius: 8px;">TELEOP EPA: <strong>${(Number(stData.epa_total || 0) - Number(stData.epa_auto || 0)).toFixed(1)}</strong></div>
            </div>`;
    } else {
        document.getElementById('detail-rank-val').innerText = `#${teamData.rank || '-'}`;
        document.getElementById('detail-expected-pts').innerHTML = `N/A <span style="font-size:1.2rem; color:var(--text-white);">PTS</span>`;
        document.getElementById('statbotics-team-content').innerHTML = `<div style="padding: 15px; color: var(--text-muted);">No Statbotics EPA available yet.</div>`;
    }

    if (State.matchTableInstance) State.matchTableInstance.destroy();
    let finalMatchLog = [];

    document.getElementById('match-history-table').innerHTML = "<div style='padding:30px; text-align:center; color:var(--text-muted); font-weight:bold;'>Syncing WOBOT & TBA Data...</div>";

    try {
        let localEvals = State.wobotMatchData.filter(m => parseInt(m.team_number, 10) === parseInt(teamData.team_number, 10));
        let tbaMatches = [];

        try {
            const { data: tbaKey } = await sbClient.from('api_keys').select('key_value').eq('name', 'tba').single();
            if (tbaKey && tbaKey.key_value) {
                const res = await apiFetchTBA(`https://www.thebluealliance.com/api/v3/team/frc${teamData.team_number}/event/${State.activeEventKey}/matches`, tbaKey.key_value);
                if (res.ok) tbaMatches = await res.json();
            }
        } catch (e) { console.warn("TBA fetch skipped or failed."); }

        const standardizeMatchKey = (rawStr) => {
            if (rawStr === undefined || rawStr === null) return "unknown";
            let s = String(rawStr).toLowerCase().replace(/[^a-z0-9]/g, '');
            if (/^\d+$/.test(s)) s = 'qm' + s;
            if (s.startsWith('q') && !s.startsWith('qm') && !s.startsWith('qf')) s = s.replace('q', 'qm');
            if (s.startsWith('qf') || s.startsWith('ef')) s = s.replace(/^(qf|ef)/, 'sf');
            return s;
        };

        let uniqueMatchKeys = new Set();
        tbaMatches.forEach(m => uniqueMatchKeys.add(standardizeMatchKey(m.comp_level + m.match_number)));
        localEvals.forEach(w => uniqueMatchKeys.add(standardizeMatchKey(w.match_number)));

        finalMatchLog = Array.from(uniqueMatchKeys).map(matchKey => {
            let tMatch = tbaMatches.find(m => standardizeMatchKey(m.comp_level + m.match_number) === matchKey);
            let wEval = localEvals.find(w => standardizeMatchKey(w.match_number) === matchKey);

            let isRed = tMatch && tMatch.alliances && tMatch.alliances.red && tMatch.alliances.red.team_keys.includes('frc' + teamData.team_number);
            let alliance = isRed ? 'red' : 'blue';
            let bd = (tMatch && tMatch.score_breakdown && tMatch.score_breakdown[alliance]) ? tMatch.score_breakdown[alliance] : null;
            let robotIndex = (tMatch && tMatch.alliances && tMatch.alliances[alliance]) ? tMatch.alliances[alliance].team_keys.indexOf('frc' + teamData.team_number) + 1 : 1;
            let totalPts = (tMatch && tMatch.alliances && tMatch.alliances[alliance]) ? tMatch.alliances[alliance].score : -1;

            const findVal = (b, keywords) => {
                if (!b) return '-';
                for (let kw of keywords) { if (b[kw] !== undefined && b[kw] !== null) return b[kw]; }
                let keys = Object.keys(b);
                for (let kw of keywords) {
                    let match = keys.find(k => k.toLowerCase().includes(kw.toLowerCase()));
                    if (match) return b[match];
                }
                return '-';
            };

            let autoPts = findVal(bd, ['totalAuto', 'autoPoints', 'autoScore']);
            let telePts = findVal(bd, ['totalTeleop', 'teleopPoints']);
            let endgameVal = findVal(bd, [`endgameRobot${robotIndex}`, `robot${robotIndex}Endgame`, `endgameStatus${robotIndex}`]);

            let accuracy = bd ? "TBA Data" : "Unscored/Pending";
            let driverAbility = "-";
            let scouter = bd ? "TBA API" : "TBA Schedule";
            let combinedNotes = "No manual scouting data recorded for this match.";

            if (wEval) {
                const wPts = calculateMatchPointsFromConfig(wEval, cfg);
                const hasDynamicScores = wEval.auton_data || wEval.teleop_data || wEval.auto_points !== undefined;
                if (hasDynamicScores) {
                    autoPts = wPts.auto_points;
                    telePts = wPts.teleop_points;
                    if (!tMatch || totalPts < 0) totalPts = wPts.total_points;
                }
                endgameVal = wEval.endgame_data?.label || wEval.endgame_status || endgameVal;
                scouter = "★ " + (wEval.scouter_name ? wEval.scouter_name.split('@')[0] : 'Scouter');
                accuracy = wEval.broke_down ? "BROKEN" : "Active";
                driverAbility = (wEval.driver_skill || 3) + "/5";

                // Build concise piece breakdown from jsonb
                const pieceTags = [];
                (cfg.gamePieces || []).forEach(piece => {
                    (piece.locations || []).forEach(loc => {
                        const a = Number(wEval.auton_data?.[piece.id]?.[loc.id]) || 0;
                        const t = Number(wEval.teleop_data?.[piece.id]?.[loc.id]) || 0;
                        if (a > 0 || t > 0) {
                            pieceTags.push(`${piece.label}${piece.locations.length > 1 ? ' ' + loc.label : ''}: A:${a}/T:${t}`);
                        }
                    });
                });
                const rpTags = (cfg.rankingPoints || [])
                    .filter(rp => wEval.rp_flags?.[rp.id] === true)
                    .map(rp => rp.label);

                const breakdownPrefix = [
                    pieceTags.length ? `[${pieceTags.join(' | ')}]` : '',
                    rpTags.length ? `[RPs: ${rpTags.join(', ')}]` : ''
                ].filter(Boolean).join(' ');

                const baseNote = wEval.notes ? `★ WOBOT: ${wEval.notes}` : "No WOBOT notes.";
                combinedNotes = breakdownPrefix ? `${breakdownPrefix}\n${baseNote}` : baseNote;
            }

            return {
                match: matchKey.toUpperCase(),
                totalPoints: totalPts,
                autoPoints: autoPts,
                teleopPoints: telePts,
                endgameStatus: endgameVal,
                accuracy: accuracy,
                driverAbility: driverAbility,
                scouter: scouter,
                notes: combinedNotes
            };
        });

        const levelOrder = { 'qm': 1, 'sf': 2, 'f': 3 };
        finalMatchLog.sort((a, b) => {
            let aLvl = a.match.toLowerCase().replace(/[0-9]/g, '');
            let bLvl = b.match.toLowerCase().replace(/[0-9]/g, '');
            let aNum = parseInt(a.match.replace(/[^0-9]/g, '')) || 0;
            let bNum = parseInt(b.match.replace(/[^0-9]/g, '')) || 0;

            let aOrder = levelOrder[aLvl] || 99;
            let bOrder = levelOrder[bLvl] || 99;

            if (aOrder !== bOrder) return aOrder - bOrder;
            return aNum - bNum;
        });

    } catch (e) {
        console.error("Hybrid merge failed", e);
    }

    State.matchTableInstance = new Tabulator("#match-history-table", {
        data: finalMatchLog,
        layout: "fitColumns",
        responsiveLayout: "collapse",
        responsiveLayoutCollapseStartOpen: false,
        columns: [
            { formatter: "responsiveCollapse", width: 30, minWidth: 30, hozAlign: "center", resizable: false, headerSort: false },
            {
                title: "MATCH", field: "match", width: 120, hozAlign: "center", responsive: 0,
                formatter: (cell) => {
                    const matchStr = cell.getValue();
                    if (!matchStr) return "-";
                    let formattedMatchCode = matchStr.trim().toLowerCase().replace(/\s+/g, '');
                    const matchKey = `${State.activeEventKey}_${formattedMatchCode}`;
                    return `<div style="display:flex; gap: 8px; align-items:center; justify-content:center;">
                                <a href="https://www.thebluealliance.com/match/${matchKey}" target="_blank" style="color:var(--text-white); font-weight:bold; text-decoration:none;">${matchStr.toUpperCase()} 🔗</a>
                                <button onclick="openMatchVideo('${matchKey}')" style="background:var(--primary-color); border:none; border-radius:4px; padding:2px 6px; cursor:pointer; color:white; font-size:0.9rem;" title="Watch Video">🎥</button>
                            </div>`;
                }
            },
            { title: "TOTAL", field: "totalPoints", width: 80, hozAlign: "center", responsive: 0 },
            { title: "AUTO", field: "autoPoints", width: 70, hozAlign: "center", responsive: 2 },
            { title: "TELEOP", field: "teleopPoints", width: 80, hozAlign: "center", responsive: 2 },
            { title: (cfg.endgame?.label || "ENDGAME").toUpperCase(), field: "endgameStatus", width: 110, hozAlign: "center", responsive: 3 },
            { title: "DRIVER", field: "driverAbility", width: 80, hozAlign: "center", responsive: 4 },
            { title: "SCOUTER", field: "scouter", width: 120, hozAlign: "center", responsive: 5 },
            {
                title: "SCOUTER NOTES", field: "notes", widthGrow: 3, minWidth: 280, responsive: 1,
                formatter: (cell) => {
                    const val = cell.getValue();
                    if (!val || val.trim() === "" || val === "-" || val.includes("Total Shift Pts: N/A")) {
                        return `<span style="color:var(--text-muted); font-style:italic;">No notes recorded</span>`;
                    }
                    let isWarning = val.includes("⚠️") || val.includes("BROKEN");
                    return `
                        <div style="background: ${isWarning ? 'rgba(220, 53, 69, 0.1)' : 'rgba(243, 156, 18, 0.1)'}; 
                                    padding: 12px; 
                                    border-radius: 6px; 
                                    border-left: 4px solid ${isWarning ? 'var(--danger-color)' : 'var(--accent-color)'}; 
                                    white-space: pre-wrap; 
                                    font-size: 0.95rem; 
                                    line-height: 1.5; 
                                    text-align: left; 
                                    color: var(--text-white); 
                                    margin: 6px 0; 
                                    word-break: break-word;">${escapeHtml(val)}</div>`;
                }
            }
        ],
    });
}

export function triggerScheduleDrillDown(teamData) {
    if (!teamData) return showToast("Team data not fully loaded yet.");
    State.returnViewOverride = 'view-schedule';
    State.returnScrollPos = window.scrollY;
    launchDrillDownProfile(teamData);
}

export function handleProfileReturn() {
    const returnTo = State.returnViewOverride || 'view-roster';
    State.returnViewOverride = null;
    switchView(returnTo);

    if (State.returnScrollPos) {
        setTimeout(() => {
            if (returnTo === 'view-compare') {
                const sbList = document.getElementById('compare-sidebar-list');
                if (sbList) sbList.scrollTop = State.returnScrollPos;
            } else {
                window.scrollTo(0, State.returnScrollPos);
            }
            State.returnScrollPos = 0;
        }, 100);
    }
}

export async function exportMergedStatboticsData() {
    const cfg = getActiveConfig();
    if (Object.keys(State.statboticsCache).length === 0 && State.globalDataCache.length === 0) {
        return showToast("No team data to export.");
    }

    try {
        const activeSeason = cfg.season || 2026;
        const { data: pitData } = await sbClient
            .from('pit_scouting')
            .select('*')
            .eq('season', activeSeason)
            .eq('event_key', State.activeEventKey);

        const csvEscape = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;

        const statboticsHeaders = ["Team_Number", "Team_Name", "Statbotics_Total_EPA", "Statbotics_Auto_EPA", "Statbotics_Rank"];
        const matchHeaders = ["Wobot_Matches", "Wobot_Avg_Total_Pts", "Wobot_Avg_Auto_Pts", "Wobot_Avg_Teleop_Pts", "Wobot_Avg_Endgame_Pts", "Wobot_Top_Endgame", "Wobot_Avg_Driver_Skill"];
        const pieceHeaders = [];
        (cfg.gamePieces || []).forEach(piece => {
            (piece.locations || []).forEach(loc => {
                pieceHeaders.push(`Wobot_Avg_Auto_${piece.id}_${loc.id}`);
                pieceHeaders.push(`Wobot_Avg_Tele_${piece.id}_${loc.id}`);
            });
        });

        const basePitHeaders = ["Wobot_Drivetrain", "Wobot_Motor", "Wobot_Intake", "Wobot_Auton_Start", "Wobot_Proud_Features", "Wobot_Pitch", "Wobot_Vulnerabilities", "Wobot_Scouter", "Static_Auton", "Center_Half_Auton", "Center_Full_Auton", "Defense_Main", "Feeder_Human", "Feeder_Floor", "Is_Kitbot"];
        const dynamicPitHeaders = (cfg.pitFields || []).map(f => `Pit_${f.id}`);

        const allHeaders = [...statboticsHeaders, ...matchHeaders, ...pieceHeaders, ...basePitHeaders, ...dynamicPitHeaders];
        let csvContent = "data:text/csv;charset=utf-8," + allHeaders.join(",") + "\r\n";

        const teamNums = new Set([
            ...Object.keys(State.statboticsCache || {}).map(n => parseInt(n, 10)),
            ...State.globalDataCache.map(t => parseInt(t.team_number, 10))
        ].filter(n => !isNaN(n)));

        [...teamNums].sort((a, b) => a - b).forEach(teamNum => {
            const stData = State.statboticsCache[teamNum] || {};
            const cachedTeam = State.globalDataCache.find(t => parseInt(t.team_number, 10) === teamNum) || {};
            const pData = (pitData || []).find(p => parseInt(p.team_number, 10) === teamNum) || cachedTeam;

            const row = [
                csvEscape(teamNum),
                csvEscape(stData.team_name || cachedTeam.team_nickname || `Team ${teamNum}`),
                csvEscape(stData.epa_total || 0),
                csvEscape(stData.epa_auto || 0),
                csvEscape(stData.rank || '-'),
                csvEscape(cachedTeam.match_count || 0),
                csvEscape(cachedTeam.avg_total_points || 0),
                csvEscape(cachedTeam.avg_auto_points || 0),
                csvEscape(cachedTeam.avg_teleop_points || 0),
                csvEscape(cachedTeam.avg_endgame_points || 0),
                csvEscape(cachedTeam.top_endgame || ''),
                csvEscape(cachedTeam.driver_skill ? Number(cachedTeam.driver_skill).toFixed(2) : 0)
            ];

            (cfg.gamePieces || []).forEach(piece => {
                (piece.locations || []).forEach(loc => {
                    row.push(csvEscape(cachedTeam[`avg_auton_${piece.id}_${loc.id}`] || 0));
                    row.push(csvEscape(cachedTeam[`avg_teleop_${piece.id}_${loc.id}`] || 0));
                });
            });

            if (pData && pData.id) {
                row.push(
                    csvEscape(pData.drivetrain || ''),
                    csvEscape(pData.drive_motor || ''),
                    csvEscape(pData.intake_loc || ''),
                    csvEscape(pData.auton_start_pos || ''),
                    csvEscape(pData.proud_features || ''),
                    csvEscape(pData.strategic_pitch || ''),
                    csvEscape(pData.vulnerabilities || ''),
                    csvEscape(pData.scouter_name || ''),
                    csvEscape(pData.tag_static_auton || false),
                    csvEscape(pData.tag_center_half || false),
                    csvEscape(pData.tag_center_full || false),
                    csvEscape(pData.tag_defense_main || false),
                    csvEscape(pData.tag_feeder_human || false),
                    csvEscape(pData.tag_feeder_floor || false),
                    csvEscape(pData.isKitbot || false)
                );
                (cfg.pitFields || []).forEach(f => {
                    const val = pData.custom_data?.[f.id] ?? pData[f.id] ?? '';
                    row.push(csvEscape(val));
                });
            } else {
                basePitHeaders.forEach(() => row.push('""'));
                dynamicPitHeaders.forEach(() => row.push('""'));
            }

            csvContent += row.join(",") + "\r\n";
        });

        const encodedUri = encodeURI(csvContent);
        const link = document.createElement("a");
        link.setAttribute("href", encodedUri);
        link.setAttribute("download", `WOBOT_Merged_Statbotics_Data_${State.activeEventKey}.csv`);
        document.body.appendChild(link);
        link.click();
        document.body.removeChild(link);

        showToast("Merged Data Exported Successfully.");
    } catch (e) {
        console.error("Export failed", e);
        showToast("Failed to generate export.");
    }
}
