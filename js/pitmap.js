import { State } from './state.js';

function getQueuedPitTeamsSet() {
    try {
        const queue = JSON.parse(localStorage.getItem('wobot_offline_queue') || '[]');
        return new Set(
            queue
                .filter(q => q && q.payload_type === 'pit' && !q.is_draft && (!q.event_key || q.event_key === State.activeEventKey))
                .map(q => parseInt(q.team_number, 10))
                .filter(n => !isNaN(n))
        );
    } catch (e) {
        return new Set();
    }
}

export function renderPitMap() {
    const container = document.getElementById('pit-map-container');
    if (!container) return;

    container.innerHTML = '';
    const queuedPitTeams = getQueuedPitTeamsSet();
    const rescoutMap = State.pendingRescoutTeams || {};
    const isTeamDone = (teamNum) => {
        const num = parseInt(teamNum, 10);
        if (queuedPitTeams.has(num)) return true;
        if (rescoutMap[num]) return false;
        return State.globalDataCache.some(d => parseInt(d.team_number, 10) === num && d.id);
    };

    const lastUpdatedStr = State.lastDataRefreshAt
        ? new Date(State.lastDataRefreshAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })
        : 'Pending';

    const teams = Array.isArray(State.globalDataCache)
        ? [...State.globalDataCache].sort((a, b) => a.team_number - b.team_number)
        : [];
    const scoutedCount = teams.filter(t => isTeamDone(t.team_number)).length;
    const syncModeLabel = ['admin', 'owner'].includes(State.currentUserRole)
        ? 'Auto-syncs every 60s'
        : 'Syncs on open';

    const topBar = document.createElement('div');
    topBar.style.cssText = 'display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:10px; margin-bottom:14px; padding:10px 14px; background:var(--field-bg); border:1px solid var(--border-grey); border-radius:8px;';
    topBar.innerHTML = `
        <div style="font-size:0.85rem; color:var(--text-muted); font-weight:800;">
            <strong style="color:var(--success-color);">${scoutedCount} / ${teams.length}</strong> Scouted • ${syncModeLabel} (Last: <strong style="color:var(--text-white);">${lastUpdatedStr}</strong>)
        </div>
        <button type="button" class="sb-btn" onclick="refreshApplicationData()" style="border-color:var(--accent-color); color:var(--accent-color);">↻ REFRESH NOW</button>
    `;
    container.appendChild(topBar);

    const getTileVisual = (teamNum, hasCloudRecord) => {
        const rescoutInfo = rescoutMap[teamNum];
        const isQueued = queuedPitTeams.has(teamNum);
        if (isQueued) return { bg: 'var(--accent-color)', status: 'Queued', action: 'queued' };
        if (rescoutInfo) return { bg: 'var(--accent-color)', status: 'Rescout', action: 'rescout', reason: rescoutInfo.reason };
        if (hasCloudRecord) return { bg: 'var(--success-color)', status: 'Scouted', action: 'view' };
        return { bg: 'var(--danger-color)', status: 'Pending', action: 'scout' };
    };

    // Fallback: When Nexus has no vector pit map (404), render an interactive Pit Status Grid
    if (!State.currentPitMap || !State.currentPitMap.pits) {
        container.style.position = 'relative';
        container.style.width = '100%';
        container.style.aspectRatio = 'unset';
        container.style.backgroundColor = 'transparent';
        container.style.border = 'none';
        container.style.overflow = 'visible';

        if (teams.length === 0) {
            const emptyMsg = document.createElement('div');
            emptyMsg.style.cssText = 'color:var(--text-muted); font-weight:bold; padding:20px;';
            emptyMsg.innerText = 'No pit map or event roster data available for this event yet.';
            container.appendChild(emptyMsg);
            return;
        }

        const banner = document.createElement('div');
        banner.style.cssText = 'color:var(--text-muted); font-size:0.85rem; font-weight:bold; margin-bottom:12px; padding:10px 14px; border:1px dashed var(--border-grey); border-radius:8px;';
        banner.innerText = `No FRC Nexus layout published for ${(State.activeEventKey || '').toUpperCase()} — showing interactive Pit Status Grid (${scoutedCount}/${teams.length} scouted).`;
        container.appendChild(banner);

        const grid = document.createElement('div');
        grid.style.cssText = 'display:grid; grid-template-columns:repeat(auto-fill, minmax(95px, 1fr)); gap:10px;';

        teams.forEach(teamData => {
            const teamNum = parseInt(teamData.team_number, 10);
            const vis = getTileVisual(teamNum, Boolean(teamData.id));

            const tile = document.createElement('div');
            tile.style.cssText = `
                display:flex;
                flex-direction:column;
                align-items:center;
                justify-content:center;
                padding:14px 8px;
                border-radius:8px;
                border:1px solid #000;
                font-weight:900;
                color:#fff;
                cursor:pointer;
                text-align:center;
                background-color:${vis.bg};
            `;
            tile.innerHTML = `
                <span style="font-size:1.1rem;">${teamNum}</span>
                <span style="font-size:0.65rem; opacity:0.95; margin-top:4px; text-transform:uppercase;">
                    ${vis.status}
                </span>
            `;
            tile.onclick = () => {
                if (vis.action === 'view') {
                    State.returnViewOverride = 'view-pitmap';
                    window.launchDrillDownProfile(teamData);
                } else if (vis.action === 'rescout') {
                    window.launchScoutingSession(teamNum, { isRescout: true, reason: vis.reason });
                } else if (vis.action === 'scout') {
                    window.launchScoutingSession(teamNum);
                }
            };

            grid.appendChild(tile);
        });

        container.appendChild(grid);
        return;
    }

    const mapData = State.currentPitMap;
    const mapSize = mapData.size;

    const mapWrapper = document.createElement('div');
    mapWrapper.style.position = 'relative';
    mapWrapper.style.width = '100%';
    mapWrapper.style.aspectRatio = `${mapSize.x} / ${mapSize.y}`;
    mapWrapper.style.backgroundColor = 'var(--field-bg)';
    mapWrapper.style.border = '2px solid var(--border-grey)';
    mapWrapper.style.borderRadius = '8px';
    mapWrapper.style.overflow = 'hidden';

    if (mapData.areas) {
        Object.keys(mapData.areas).forEach(areaId => {
            const area = mapData.areas[areaId];
            const div = document.createElement('div');
            div.style.position = 'absolute';

            const leftPerc = ((area.position.x - (area.size.x / 2)) / mapSize.x) * 100;
            const topPerc = ((area.position.y - (area.size.y / 2)) / mapSize.y) * 100;
            const widthPerc = (area.size.x / mapSize.x) * 100;
            const heightPerc = (area.size.y / mapSize.y) * 100;

            div.style.left = `${leftPerc}%`;
            div.style.top = `${topPerc}%`;
            div.style.width = `${widthPerc}%`;
            div.style.height = `${heightPerc}%`;

            div.style.display = 'flex';
            div.style.alignItems = 'center';
            div.style.justifyContent = 'center';
            div.style.backgroundColor = 'rgba(255, 255, 255, 0.1)';
            div.style.border = '1px dashed var(--border-light)';
            div.style.color = 'var(--text-muted)';
            div.style.fontSize = '0.65rem';
            div.style.textAlign = 'center';
            div.style.padding = '2px';
            div.style.boxSizing = 'border-box';
            div.innerText = area.label || '';

            if (area.angle) {
                div.style.transform = `rotate(${area.angle}deg)`;
            }

            mapWrapper.appendChild(div);
        });
    }

    Object.keys(mapData.pits).forEach(pitId => {
        const pit = mapData.pits[pitId];
        const teamNum = pit.team ? parseInt(pit.team, 10) : null;

        const teamData = teamNum ? State.globalDataCache.find(d => parseInt(d.team_number, 10) === teamNum) : null;
        const vis = teamNum ? getTileVisual(teamNum, Boolean(teamData && teamData.id)) : null;

        const div = document.createElement('div');
        div.style.position = 'absolute';

        const leftPerc = ((pit.position.x - (pit.size.x / 2)) / mapSize.x) * 100;
        const topPerc = ((pit.position.y - (pit.size.y / 2)) / mapSize.y) * 100;
        const widthPerc = (pit.size.x / mapSize.x) * 100;
        const heightPerc = (pit.size.y / mapSize.y) * 100;

        div.style.left = `${leftPerc}%`;
        div.style.top = `${topPerc}%`;
        div.style.width = `${widthPerc}%`;
        div.style.height = `${heightPerc}%`;

        div.style.display = 'flex';
        div.style.alignItems = 'center';
        div.style.justifyContent = 'center';
        div.style.border = '1px solid #000';
        div.style.boxSizing = 'border-box';

        div.style.fontWeight = 'bold';
        div.style.color = '#fff';
        div.style.fontSize = '0.75rem';

        if (teamNum && vis) {
            div.style.backgroundColor = vis.bg;
            div.innerText = vis.action === 'rescout' ? `${teamNum} ↻` : teamNum;
            div.style.cursor = 'pointer';
            div.onclick = () => {
                if (vis.action === 'view' && teamData) {
                    State.returnViewOverride = 'view-pitmap';
                    window.launchDrillDownProfile(teamData);
                } else if (vis.action === 'rescout') {
                    window.launchScoutingSession(teamNum, { isRescout: true, reason: vis.reason });
                } else if (vis.action === 'scout') {
                    window.launchScoutingSession(teamNum);
                }
            };
        } else {
            div.style.backgroundColor = 'var(--bg-black)';
        }

        if (pit.angle) {
            div.style.transform = `rotate(${pit.angle}deg)`;
        }

        mapWrapper.appendChild(div);
    });

    container.appendChild(mapWrapper);
}
