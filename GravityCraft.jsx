// SPDX-License-Identifier: MIT
// Copyright (c) 2026 dezuhan (https://github.com/dezuhan)

/*
    GravityCraft 1.2.0 for EffectCraft & Adobe After Effects

    A Newton 4-inspired 2D rigid & soft-body physics engine for EffectCraft and
    After Effects. Turns selected layers into 2D physics bodies, simulates
    gravity, forces, collisions, 7 body types, 7 joint types, Waterlike,
    Comp Walls, Grenade, Teleportation, and Triggermatic, then bakes the result
    into standard Position / Rotation keyframes.

    1.2.0 KEYFRAME BUDGET
    A per-frame bake is only as accurate as the frame it lands on, but it costs
    one key per frame per channel: 20 layers over 8s at 30fps is 9600 keys, and
    scrubbing that is slow. This build keeps the simulation exactly as it is and
    thins the written keys afterwards:

      Exact      - one key per frame, as before. Reference output, and the
                   default, so an upgrade changes nothing until you pick a mode.
      Reduce     - drop keys the curve does not need. A key is kept when the
                   linear chord across a run of samples stays inside Tolerance
                   (px for Position, deg for Rotation). Resting bodies collapse
                   to their first and last key; a fall collapses to its start
                   and end. Runs are always cut at a collision, an impulse or a
                   velocity flip, so a bounce never gets rounded away.
      Fit Curves - same reduction, but a kept run is written as two keys with
                   temporal ease handles instead of a straight line. A ballistic
                   arc is exactly a cubic Bezier, so a whole flight phase costs
                   two keys and reproduces the frame-exact pose. Every fitted
                   run is checked against the simulated samples and falls back
                   to its own reduced keys when it drifts past Tolerance.

    Tolerance is the only accuracy knob: 0 keyframes is exact, 0.1px is
    invisible, 1px is fine for motion blur and depth.

    Install: Copy GravityCraft.jsx to EffectCraft's ScriptUI Panels folder
    (or File > Scripts > Install ScriptUI Panel...), then open
    Window > GravityCraft.jsx.
    Also runs as a floating window via File > Scripts > Run Script File...
*/

(function GravityCraft(host) {
    var NAME = "GravityCraft", VERSION = "1.2.0", SECTION = "GravityCraft";

    // ------------------------------------------------------------------ settings

    var NUM = {
        gravityX:        { min: -3000, max: 3000, dec: 0, def: 0 },
        gravityY:        { min: -3000, max: 3000, dec: 0, def: 980 },
        airDrag:         { min: 0, max: 100, dec: 0, def: 0 },
        timeScale:       { min: 0.1, max: 3, dec: 2, def: 1 },
        density:         { min: 0.1, max: 10, dec: 2, def: 1 },
        bounce:          { min: 0, max: 100, dec: 0, def: 35 },
        friction:        { min: 0, max: 100, dec: 0, def: 45 },
        gravScale:       { min: -3, max: 3, dec: 2, def: 1 },
        colGroup:        { min: 0, max: 4, dec: 0, def: 0 },
        aematicStiff:    { min: 1, max: 200, dec: 0, def: 45 },
        aematicDamp:     { min: 0, max: 100, dec: 0, def: 35 },
        waterLevel:      { min: 0, max: 100, dec: 0, def: 55 },
        waterDensity:    { min: 0.1, max: 3, dec: 2, def: 0.7 },
        waterDrag:       { min: 0, max: 100, dec: 0, def: 70 },
        stiffness:       { min: 0, max: 100, dec: 0, def: 40 },
        jointDamp:       { min: 0, max: 100, dec: 0, def: 20 },
        motor:           { min: -720, max: 720, dec: 0, def: 180 },
        pistonAxis:      { min: -180, max: 180, dec: 0, def: 90 },
        pistonMin:       { min: -1000, max: 1000, dec: 0, def: -120 },
        pistonMax:       { min: -1000, max: 1000, dec: 0, def: 120 },
        grenadeTime:     { min: 0, max: 60, dec: 2, def: 0.5 },
        grenadeRadius:   { min: 10, max: 3000, dec: 0, def: 350 },
        grenadeStrength: { min: 0, max: 5000, dec: 0, def: 1200 },
        grenadeUpBias:   { min: 0, max: 100, dec: 0, def: 20 },
        portalRadius:    { min: 5, max: 500, dec: 0, def: 45 },
        portalVelScale:  { min: 0, max: 3, dec: 2, def: 1 },
        trigTime:        { min: 0, max: 60, dec: 2, def: 0.5 },
        trigThresh:      { min: 0, max: 5000, dec: 0, def: 200 },
        trigImpX:        { min: -3000, max: 3000, dec: 0, def: 0 },
        trigImpY:        { min: -3000, max: 3000, dec: 0, def: -600 },
        keyTolerance:    { min: 0, max: 5, dec: 2, def: 0.1 }
    };

    // Exact writes every frame. Reduce drops the frames a straight segment
    // already covers. Fit replaces a covered run with two keys and easies.
    var KEY_MODE_EXACT = 1, KEY_MODE_REDUCE = 2, KEY_MODE_FIT = 3;

    var BOOL = {
        wallTop: true, wallBottom: true, wallLeft: true, wallRight: true,
        collisions: true, rotation: true, inherit: true,
        waterOn: false, useWorkArea: false, autoSave: true
    };

    var BODY_TYPES = ["dynamic", "static", "kinematic", "dormant", "aematic", "dead", "sensor"];
    var BODY_LABELS = ["Dynamic", "Static", "Kinematic", "Dormant", "Aematic", "Dead", "Sensor"];
    var JOINT_TYPES = ["weld", "distance", "piston", "pivot", "spring", "wheel", "blob"];
    var JOINT_LABELS = ["Weld", "Distance", "Piston", "Pivot", "Spring", "Wheel", "Blob"];
    var TRIG_CONDS = ["onCollision", "onEnterSensor", "atTime", "onSpeedAbove"];
    var TRIG_COND_LABELS = ["On Collision", "On Enter Sensor", "At Time", "Speed Above"];
    var TRIG_ACTS = ["wake", "impulse", "grenade", "setDynamic", "flipGravity"];
    var TRIG_ACT_LABELS = ["Wake Dormant", "Apply Impulse", "Detonate Grenade", "Make Dynamic", "Flip Gravity"];

    var PRESETS = [
        { name: "Earth Gravity", vals: { gravityX: 0, gravityY: 980, airDrag: 0, density: 1, bounce: 35, friction: 45, waterOn: false } },
        { name: "Moon Gravity", vals: { gravityX: 0, gravityY: 162, airDrag: 0, density: 1, bounce: 50, friction: 40, waterOn: false } },
        { name: "Zero-G Float", vals: { gravityX: 0, gravityY: 0, airDrag: 4, density: 1, bounce: 80, friction: 15, waterOn: false } },
        { name: "Bouncy Arcade", vals: { gravityX: 0, gravityY: 1200, airDrag: 0, density: 1, bounce: 88, friction: 20, waterOn: false } },
        { name: "Heavy Metal", vals: { gravityX: 0, gravityY: 1400, airDrag: 0, density: 5, bounce: 10, friction: 75, waterOn: false } },
        { name: "Under Water", vals: { gravityX: 0, gravityY: 980, airDrag: 5, density: 0.7, bounce: 15, friction: 35, waterOn: true, waterLevel: 15, waterDensity: 1.2, waterDrag: 65 } },
        { name: "Sticky Slime", vals: { gravityX: 0, gravityY: 980, airDrag: 25, density: 1.5, bounce: 0, friction: 100, waterOn: false } }
    ];

    var SAMPLES = [
        { id: "stack", name: "1. Falling Stack" },
        { id: "cradle", name: "2. Pendulum Chain" },
        { id: "pistonWheel", name: "3. Piston & Wheel" },
        { id: "blob", name: "4. Soft Blob Cluster" },
        { id: "water", name: "5. Water Buoyancy" },
        { id: "grenade", name: "6. Grenade Blast" },
        { id: "portal", name: "7. Portal Loop" },
        { id: "triggermatic", name: "8. Triggermatic" },
        { id: "aematic", name: "9. Aematic Spring" }
    ];

    var PRESET_LABELS = [], SAMPLE_LABELS = [], _pi;
    for (_pi = 0; _pi < PRESETS.length; _pi++) PRESET_LABELS.push(PRESETS[_pi].name);
    for (_pi = 0; _pi < SAMPLES.length; _pi++) SAMPLE_LABELS.push(SAMPLES[_pi].name);

    var MENU = {
        mode:      { labels: ["Replace", "Add"], def: 1 },
        quality:   { labels: ["Low", "Medium", "High"], def: 2 },
        keyMode:   { labels: ["Exact (per frame)", "Reduce", "Fit Curves"], def: 1 },
        bodyType:  { labels: BODY_LABELS, def: 1 },
        jointType: { labels: JOINT_LABELS, def: 4 },
        trigCond:  { labels: TRIG_COND_LABELS, def: 2 },
        trigAct:   { labels: TRIG_ACT_LABELS, def: 1 },
        preset:    { labels: PRESET_LABELS, def: 1 },
        sample:    { labels: SAMPLE_LABELS, def: 1 }
    };

    var QUALITY = [
        { sub: 3, it: 6, rounds: 1 },
        { sub: 5, it: 8, rounds: 1 },
        { sub: 8, it: 12, rounds: 2 }
    ];

    function clamp(v, lo, hi) { return Math.min(hi, Math.max(lo, v)); }
    function roundTo(v, dec) { var f = Math.pow(10, dec || 0); return Math.round(v * f) / f; }
    function dist2(ax, ay, bx, by) { var dx = bx - ax, dy = by - ay; return Math.sqrt(dx * dx + dy * dy); }
    function angleDiff(a, b) {
        var d = a - b;
        while (d > Math.PI) d -= Math.PI * 2;
        while (d < -Math.PI) d += Math.PI * 2;
        return d;
    }

    function defaultState() {
        var s = {}, k;
        for (k in NUM) s[k] = NUM[k].def;
        for (k in BOOL) s[k] = BOOL[k];
        for (k in MENU) s[k] = MENU[k].def;
        return s;
    }

    function sanitize(o) {
        var s = defaultState(), k, v;
        if (!o) return s;
        for (k in NUM) {
            v = Number(o[k]);
            if (isFinite(v)) s[k] = roundTo(clamp(v, NUM[k].min, NUM[k].max), NUM[k].dec);
        }
        for (k in BOOL) if (typeof o[k] === "boolean") s[k] = o[k];
        for (k in MENU) {
            v = Math.round(Number(o[k]));
            if (isFinite(v) && v >= 1 && v <= MENU[k].labels.length) s[k] = v;
        }
        return s;
    }

    var st = defaultState();
    try {
        if (app.settings.haveSetting(SECTION, "state")) {
            st = sanitize(JSON.parse(app.settings.getSetting(SECTION, "state")));
        }
    } catch (e) {}

    function saveState() {
        try {
            app.settings.saveSetting(SECTION, "state", JSON.stringify(st));
            if (st.autoSave) {
                app.settings.saveSetting(SECTION, "backup", JSON.stringify({
                    time: new Date().getTime(),
                    state: st,
                    compData: compData
                }));
            }
        } catch (e) {}
    }

    // Per-composition data stored in comp.comment (#GravityCraft# ... #END GravityCraft#)
    var compData = null, compDataId = -1, compDataComp = null, compDataRaw = null;
    var DATA_OPEN = "#GravityCraft#", DATA_CLOSE = "#END GravityCraft#";

    function freshCompData() {
        return { bodies: {}, joints: [], grenades: [], portals: [], triggers: [] };
    }

    function splitComment(text) {
        var s = String(text === null || text === undefined ? "" : text);
        var open = s.indexOf(DATA_OPEN), close = s.indexOf(DATA_CLOSE);
        if (open < 0 || close < open) return { user: s, data: null };
        var body = s.substring(open + DATA_OPEN.length, close);
        var user = (s.substring(0, open) + s.substring(close + DATA_CLOSE.length)).replace(/\s+$/g, "");
        user = user.replace(/\n{3,}/g, "\n\n");
        var data = null;
        try { data = JSON.parse(body); } catch (e) { data = null; }
        return { user: user, data: data };
    }

    function joinComment(user, data) {
        var u = String(user === null || user === undefined ? "" : user).replace(/\s+$/g, "");
        if (!data) return u;
        return (u ? u + "\n" : "") + DATA_OPEN + JSON.stringify(data) + DATA_CLOSE;
    }

    function normalizeBodyCfg(b) {
        var type = String((b && b.type) || "dynamic").toLowerCase();
        var valid = false, i;
        for (i = 0; i < BODY_TYPES.length; i++) if (BODY_TYPES[i] === type) { valid = true; break; }
        if (!valid) type = "dynamic";
        return {
            type: type,
            density: (b && isFinite(Number(b.density))) ? clamp(Number(b.density), 0.05, 50) : null,
            bounce: (b && isFinite(Number(b.bounce))) ? clamp(Number(b.bounce), 0, 100) : null,
            friction: (b && isFinite(Number(b.friction))) ? clamp(Number(b.friction), 0, 100) : null,
            gravScale: (b && isFinite(Number(b.gravScale))) ? clamp(Number(b.gravScale), -5, 5) : 1,
            colGroup: (b && isFinite(Number(b.colGroup))) ? clamp(Math.round(Number(b.colGroup)), 0, 4) : 0,
            wakeThreshold: (b && isFinite(Number(b.wakeThreshold))) ? Math.max(0, Number(b.wakeThreshold)) : 12
        };
    }

    function normalizeCompData(o) {
        var d = freshCompData(), i, k;
        if (!o) return d;
        if (o.bodies && typeof o.bodies === "object") {
            for (k in o.bodies) {
                if (o.bodies.hasOwnProperty(k)) d.bodies[k] = normalizeBodyCfg(o.bodies[k]);
            }
        }
        if (o.joints instanceof Array) {
            for (i = 0; i < o.joints.length; i++) {
                var j = o.joints[i];
                if (!j || j.a === undefined || !(j.la instanceof Array) || !(j.lb instanceof Array)) continue;
                d.joints.push({
                    id: isFinite(Number(j.id)) ? Number(j.id) : Date.now() + i,
                    type: String(j.type || "pivot"),
                    a: Math.round(Number(j.a)),
                    b: j.b === null || j.b === undefined ? null : Math.round(Number(j.b)),
                    la: [Number(j.la[0]) || 0, Number(j.la[1]) || 0],
                    lb: [Number(j.lb[0]) || 0, Number(j.lb[1]) || 0],
                    rest: Number(j.rest) || 0,
                    stiffness: isFinite(Number(j.stiffness)) ? Number(j.stiffness) : 40,
                    damping: isFinite(Number(j.damping)) ? Number(j.damping) : 0.2,
                    motor: Number(j.motor) || 0,
                    relAngle: Number(j.relAngle) || 0,
                    axisAngle: Number(j.axisAngle) || 0,
                    minLimit: isFinite(Number(j.minLimit)) ? Number(j.minLimit) : -120,
                    maxLimit: isFinite(Number(j.maxLimit)) ? Number(j.maxLimit) : 120
                });
            }
        }
        if (o.grenades instanceof Array) {
            for (i = 0; i < o.grenades.length; i++) {
                var g = o.grenades[i];
                if (!g) continue;
                d.grenades.push({
                    id: isFinite(Number(g.id)) ? Number(g.id) : Date.now() + i,
                    name: String(g.name || ("Grenade " + (i + 1))),
                    layerId: g.layerId ? Math.round(Number(g.layerId)) : null,
                    x: Number(g.x) || 0,
                    y: Number(g.y) || 0,
                    time: Math.max(0, Number(g.time) || 0),
                    radius: Math.max(10, Number(g.radius) || 350),
                    strength: Number(g.strength) || 1200,
                    upBias: clamp(Number(g.upBias) || 0, 0, 100)
                });
            }
        }
        if (o.portals instanceof Array) {
            for (i = 0; i < o.portals.length; i++) {
                var p = o.portals[i];
                if (!p) continue;
                d.portals.push({
                    id: isFinite(Number(p.id)) ? Number(p.id) : Date.now() + i,
                    name: String(p.name || ("Portal " + (i + 1))),
                    inLayerId: p.inLayerId ? Math.round(Number(p.inLayerId)) : null,
                    outLayerId: p.outLayerId ? Math.round(Number(p.outLayerId)) : null,
                    inX: Number(p.inX) || 0, inY: Number(p.inY) || 0,
                    outX: Number(p.outX) || 0, outY: Number(p.outY) || 0,
                    radius: Math.max(5, Number(p.radius) || 45),
                    velScale: isFinite(Number(p.velScale)) ? clamp(Number(p.velScale), 0, 3) : 1,
                    cooldown: isFinite(Number(p.cooldown)) ? Math.max(1, Math.round(Number(p.cooldown))) : 12
                });
            }
        }
        if (o.triggers instanceof Array) {
            for (i = 0; i < o.triggers.length; i++) {
                var tr = o.triggers[i];
                if (!tr) continue;
                d.triggers.push({
                    id: isFinite(Number(tr.id)) ? Number(tr.id) : Date.now() + i,
                    name: String(tr.name || ("Trigger " + (i + 1))),
                    cond: String(tr.cond || "onEnterSensor"),
                    sourceId: tr.sourceId ? Math.round(Number(tr.sourceId)) : null,
                    targetId: tr.targetId ? Math.round(Number(tr.targetId)) : null,
                    time: Math.max(0, Number(tr.time) || 0),
                    threshold: Math.max(0, Number(tr.threshold) || 200),
                    action: String(tr.action || "wake"),
                    ix: Number(tr.ix) || 0,
                    iy: Number(tr.iy) || -600
                });
            }
        }
        return d;
    }

    function readCompData(comp) {
        var c = null;
        try { c = comp.comment; } catch (e) {}
        var parts = splitComment(c);
        return { data: normalizeCompData(parts.data), user: parts.user };
    }

    function ensureCompData(comp) {
        if (!comp) return null;
        var raw = "";
        try { raw = String(comp.comment === null || comp.comment === undefined ? "" : comp.comment); } catch (e0) {}
        if (compData && compDataId === comp.id && compDataRaw === raw) return compData;
        var loaded = readCompData(comp);
        compDataRaw = raw;
        compData = loaded.data;
        compDataId = comp.id;
        compDataComp = comp;
        var changed = false, k;
        for (k in compData.bodies) {
            if (compData.bodies.hasOwnProperty(k)) {
                if (!layerById(comp, Number(k))) { delete compData.bodies[k]; changed = true; }
            }
        }
        if (changed) saveCompData();
        return compData;
    }

    function saveCompData() {
        if (!compDataComp || !compData) return;
        try {
            var user = "";
            try { user = splitComment(compDataComp.comment).user; } catch (e) {}
            var payload = {
                version: 1,
                bodies: compData.bodies,
                joints: compData.joints,
                grenades: compData.grenades,
                portals: compData.portals,
                triggers: compData.triggers
            };
            compDataComp.comment = joinComment(user, payload);
            compDataRaw = String(compDataComp.comment === null || compDataComp.comment === undefined ? "" : compDataComp.comment);
            if (st.autoSave) saveState();
        } catch (e2) {}
    }

    function getBodyCfg(id) {
        if (!compData || !compData.bodies || !compData.bodies[String(id)]) {
            return normalizeBodyCfg({ type: "dynamic" });
        }
        return compData.bodies[String(id)];
    }

    function setBodyCfg(id, cfg) {
        if (!compData) return;
        compData.bodies[String(id)] = normalizeBodyCfg(cfg);
    }

    // ------------------------------------------------------------------ layer helpers

    function activeComp() {
        try {
            var c = app.project.activeItem;
            if (c && c instanceof CompItem) return c;
        } catch (e) {}
        return null;
    }

    function selectedLayersOf(comp) {
        var out = [], i;
        if (!comp) return out;
        try {
            var s = comp.selectedLayers;
            for (i = 0; i < s.length; i++) out.push(s[i]);
        } catch (e) {}
        return out;
    }

    function targetComp() {
        var active = activeComp(), i, c, items, n;
        if (active && selectedLayersOf(active).length) return active;
        try { items = app.project.items; n = items.length; } catch (e) { n = 0; }
        for (i = 1; i <= n; i++) {
            c = null;
            try { c = items[i]; } catch (e2) {}
            if (c && c instanceof CompItem && selectedLayersOf(c).length) return c;
        }
        return active;
    }

    function compsWithSelection() {
        var out = [], items = null, n = 0, i, c;
        try { items = app.project.items; n = items.length; } catch (e) { n = 0; }
        for (i = 1; i <= n; i++) {
            c = null;
            try { c = items[i]; } catch (e2) {}
            if (c && c instanceof CompItem && selectedLayersOf(c).length) out.push(c);
        }
        return out;
    }

    function layerById(comp, id) {
        if (!comp || !id) return null;
        var n = 0, i, L;
        try { n = comp.numLayers || 0; } catch (e) {}
        for (i = 1; i <= n; i++) {
            L = null;
            try { L = comp.layer(i); } catch (e2) {}
            if (L && L.id === id) return L;
        }
        return null;
    }

    function layerName(comp, id) {
        var L = layerById(comp, id);
        return L ? L.name : "layer " + id;
    }

    function depthOf(L) {
        var d = 0, p = L ? L.parent : null;
        while (p) { d++; p = p.parent; }
        return d;
    }

    function unsupportedLayer(L) {
        try {
            if (typeof CameraLayer !== "undefined" && L instanceof CameraLayer) return true;
            if (typeof LightLayer !== "undefined" && L instanceof LightLayer) return true;
        } catch (e) {}
        try { if (!L.property("ADBE Transform Group")) return true; } catch (e2) { return true; }
        return false;
    }

    function matMul(m1, m2) {
        return [
            m1[0] * m2[0] + m1[2] * m2[1], m1[1] * m2[0] + m1[3] * m2[1],
            m1[0] * m2[2] + m1[2] * m2[3], m1[1] * m2[2] + m1[3] * m2[3],
            m1[0] * m2[4] + m1[2] * m2[5] + m1[4], m1[1] * m2[4] + m1[3] * m2[5] + m1[5]
        ];
    }
    function matApply(m, x, y) { return [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]]; }
    function matInvert(m) {
        var det = m[0] * m[3] - m[1] * m[2];
        if (Math.abs(det) < 1e-12) return null;
        var id = 1 / det;
        return [
            m[3] * id, -m[1] * id, -m[2] * id, m[0] * id,
            (m[2] * m[5] - m[3] * m[4]) * id, (m[1] * m[4] - m[0] * m[5]) * id
        ];
    }

    function trProp(L, id) {
        try { var tr = L.property("ADBE Transform Group"); return tr ? tr.property(id) : null; } catch (e) { return null; }
    }

    function layerLocalMatrix(L, t) {
        var ap = trProp(L, "ADBE Anchor Point");
        var anchor = ap ? ap.valueAtTime(t, false) : [0, 0, 0];
        var pos = trProp(L, "ADBE Position");
        var px = 0, py = 0;
        if (pos) {
            if (pos.dimensionsSeparated) {
                var p0 = trProp(L, "ADBE Position_0"), p1 = trProp(L, "ADBE Position_1");
                px = p0 ? p0.valueAtTime(t, false) : 0;
                py = p1 ? p1.valueAtTime(t, false) : 0;
            } else {
                var pv = pos.valueAtTime(t, false);
                px = pv[0]; py = pv[1];
            }
        }
        var sp = trProp(L, "ADBE Scale");
        var sc = sp ? sp.valueAtTime(t, false) : [100, 100];
        var sx = sc[0] / 100, sy = sc.length > 1 ? sc[1] / 100 : sx;
        var rp = trProp(L, "ADBE Rotate Z");
        var r = (rp ? rp.valueAtTime(t, false) : 0) * Math.PI / 180;
        var c = Math.cos(r), s = Math.sin(r);
        return [
            c * sx, s * sx, -s * sy, c * sy,
            px - (c * sx * anchor[0] - s * sy * anchor[1]),
            py - (s * sx * anchor[0] + c * sy * anchor[1])
        ];
    }

    function layerWorldMatrix(L, t) {
        var chain = [], p = L;
        while (p) { chain.unshift(p); p = p.parent; }
        var m = [1, 0, 0, 1, 0, 0];
        for (var i = 0; i < chain.length; i++) m = matMul(m, layerLocalMatrix(chain[i], t));
        return m;
    }

    function compToParent(L, pt, t) {
        var P = L ? L.parent : null;
        if (!P) return [pt[0], pt[1]];
        var inv = matInvert(layerWorldMatrix(P, t));
        return inv ? matApply(inv, pt[0], pt[1]) : [pt[0], pt[1]];
    }

    function localAngleForWorld(L, worldAngle, t) {
        var P = L ? L.parent : null;
        if (!P) return worldAngle;
        var m = layerWorldMatrix(P, t);
        var px = m[0], py = m[1], qx = m[2], qy = m[3];
        var cx = Math.cos(worldAngle), cy = Math.sin(worldAngle);
        var r = Math.atan2(px * cy - py * cx, -(qx * cy - qy * cx));
        var wx = px * Math.cos(r) + qx * Math.sin(r);
        var wy = py * Math.cos(r) + qy * Math.sin(r);
        if (wx * cx + wy * cy < 0) r += Math.PI;
        return r;
    }

    function layerRect(L, t) {
        var r = null;
        try { r = L.sourceRectAtTime(t, false); } catch (e) {}
        if (!r || !(r.width > 0) || !(r.height > 0)) {
            var w = 0, h = 0;
            try { w = L.width; h = L.height; } catch (e2) {}
            if (!(w > 0)) w = 100;
            if (!(h > 0)) h = 100;
            r = { left: 0, top: 0, width: w, height: h };
        }
        return r;
    }

    function readPose(L, t) {
        var tr = L.property("ADBE Transform Group");
        if (!tr) return null;
        var rect = layerRect(L, t);
        var m = layerWorldMatrix(L, t);
        var cl = [rect.left + rect.width / 2, rect.top + rect.height / 2];
        var p0 = matApply(m, rect.left, rect.top);
        var p10 = matApply(m, rect.left + rect.width, rect.top);
        var p01 = matApply(m, rect.left, rect.top + rect.height);
        var pc = matApply(m, cl[0], cl[1]);
        var w = dist2(p0[0], p0[1], p10[0], p10[1]);
        var h = dist2(p0[0], p0[1], p01[0], p01[1]);
        if (!(w > 0.01) || !(h > 0.01)) { w = rect.width; h = rect.height; }
        if (!(w > 0.01)) w = 100;
        if (!(h > 0.01)) h = 100;
        var a = Math.atan2(p10[1] - p0[1], p10[0] - p0[0]);
        return { x: pc[0], y: pc[1], a: a, hw: w / 2, hh: h / 2, rect: rect, centerLocal: cl, shape: false, poly: null, refLocal: null };
    }

    function transformPointList(pts, m) {
        var out = [], i;
        for (i = 0; i < pts.length; i++) out.push(matApply(m, pts[i][0], pts[i][1]));
        return out;
    }

    function bezierPoint(p0, c0, c1, p1, t) {
        var u = 1 - t, u2 = u * u, t2 = t * t;
        return [
            u2 * u * p0[0] + 3 * u2 * t * (p0[0] + c0[0]) + 3 * u * t2 * (p1[0] + c1[0]) + t2 * t * p1[0],
            u2 * u * p0[1] + 3 * u2 * t * (p0[1] + c0[1]) + 3 * u * t2 * (p1[1] + c1[1]) + t2 * t * p1[1]
        ];
    }

    function flattenShape(sh) {
        if (!sh) return null;
        var v = sh.vertices || [], inT = sh.inTangents || [], outT = sh.outTangents || [];
        var n = v.length;
        if (n < 2) return null;
        var closed = !!sh.closed, segCount = closed ? n : n - 1, pts = [], i, s;
        for (i = 0; i < segCount; i++) {
            var j = (i + 1) % n;
            var p0 = [v[i][0], v[i][1]], p1 = [v[j][0], v[j][1]];
            var c0 = outT[i] || [0, 0], c1 = inT[j] || [0, 0];
            if ((c0[0] * c0[0] + c0[1] * c0[1] + c1[0] * c1[0] + c1[1] * c1[1]) <= 0.0001) {
                pts.push(p0);
            } else {
                var chord = dist2(p0[0], p0[1], p1[0], p1[1]);
                var ctrl = dist2(p0[0], p0[1], p0[0] + c0[0], p0[1] + c0[1]) + dist2(p1[0], p1[1], p1[0] + c1[0], p1[1] + c1[1]);
                var steps = Math.max(4, Math.min(12, Math.ceil((chord + ctrl) / 18)));
                for (s = 0; s < steps; s++) pts.push(bezierPoint(p0, c0, c1, p1, s / steps));
            }
        }
        if (!closed) pts.push([v[n - 1][0], v[n - 1][1]]);
        var out = [];
        for (i = 0; i < pts.length; i++) {
            var p = pts[i];
            if (!out.length || dist2(p[0], p[1], out[out.length - 1][0], out[out.length - 1][1]) > 0.01) out.push(p);
        }
        if (out.length > 2 && dist2(out[0][0], out[0][1], out[out.length - 1][0], out[out.length - 1][1]) < 0.01) out.pop();
        if (out.length > 96) {
            var dec = [], stride = out.length / 96;
            for (i = 0; i < 96; i++) dec.push(out[Math.floor(i * stride)]);
            out = dec;
        }
        return out.length >= 3 ? out : null;
    }

    function groupMatrix(group, t) {
        var tr = null;
        try { tr = group.property("ADBE Vector Transform Group"); } catch (e) {}
        if (!tr) return [1, 0, 0, 1, 0, 0];
        var ap = tr.property("ADBE Vector Anchor"), pp = tr.property("ADBE Vector Position");
        var sp = tr.property("ADBE Vector Scale"), rp = tr.property("ADBE Vector Rotation");
        var anchor = ap ? ap.valueAtTime(t, false) : [0, 0];
        var pos = pp ? pp.valueAtTime(t, false) : [0, 0];
        var sc = sp ? sp.valueAtTime(t, false) : [100, 100];
        var rot = rp ? rp.valueAtTime(t, false) : 0;
        var sx = sc[0] / 100, sy = (sc.length > 1 ? sc[1] : sc[0]) / 100;
        var r = rot * Math.PI / 180, c = Math.cos(r), s = Math.sin(r);
        return [
            c * sx, s * sx, -s * sy, c * sy,
            pos[0] - (c * sx * anchor[0] - s * sy * anchor[1]),
            pos[1] - (s * sx * anchor[0] + c * sy * anchor[1])
        ];
    }

    function isShapeLayer(L) {
        try { return !!L.property("ADBE Root Vectors Group"); } catch (e) { return false; }
    }

    function parametricPoints(p, t) {
        function val(name, def) {
            try { var q = p.property(name); if (!q) return def; var v = q.valueAtTime(t, false); return v === undefined || v === null ? def : v; } catch (e) { return def; }
        }
        var match = p.matchName;
        if (match === "ADBE Vector Shape - Rect") {
            var size = val("ADBE Vector Rect Size", [100, 100]), pos = val("ADBE Vector Rect Position", [0, 0]);
            var hw = size[0] / 2, hh = size[1] / 2;
            var r = Math.min(Math.max(0, Number(val("ADBE Vector Rect Roundness", 0)) || 0), hw, hh);
            if (r < 0.5) {
                return [[pos[0] - hw, pos[1] - hh], [pos[0] + hw, pos[1] - hh], [pos[0] + hw, pos[1] + hh], [pos[0] - hw, pos[1] + hh]];
            }
            var rpts = [], segs = 6, ci, si;
            var corners = [
                [pos[0] + hw - r, pos[1] - hh + r, -Math.PI / 2],
                [pos[0] + hw - r, pos[1] + hh - r, 0],
                [pos[0] - hw + r, pos[1] + hh - r, Math.PI / 2],
                [pos[0] - hw + r, pos[1] - hh + r, Math.PI]
            ];
            for (ci = 0; ci < 4; ci++) {
                var cc = corners[ci];
                for (si = 0; si <= segs; si++) {
                    var ang = cc[2] + (Math.PI / 2) * (si / segs);
                    rpts.push([cc[0] + Math.cos(ang) * r, cc[1] + Math.sin(ang) * r]);
                }
            }
            return rpts;
        }
        if (match === "ADBE Vector Shape - Ellipse") {
            var es = val("ADBE Vector Ellipse Size", [100, 100]), ep = val("ADBE Vector Ellipse Position", [0, 0]);
            var n = 24, pts = [], i;
            for (i = 0; i < n; i++) { var a = i * Math.PI * 2 / n; pts.push([ep[0] + Math.cos(a) * es[0] / 2, ep[1] + Math.sin(a) * es[1] / 2]); }
            return pts;
        }
        if (match === "ADBE Vector Shape - Star") {
            var type = val("ADBE Vector Star Type", 1), np = Math.max(3, Math.round(val("ADBE Vector Star Points", 5)));
            var sp = val("ADBE Vector Star Position", [0, 0]), rot = val("ADBE Vector Star Rotation", 0) * Math.PI / 180;
            var inner = val("ADBE Vector Star Inner Radius", 50), outer = val("ADBE Vector Star Outer Radius", 100);
            var count = type === 1 ? np * 2 : np, out = [], k;
            for (k = 0; k < count; k++) {
                var ang = -Math.PI / 2 + rot + k * Math.PI * 2 / count;
                var r = (type === 1 && (k % 2) === 1) ? inner : outer;
                out.push([sp[0] + Math.cos(ang) * r, sp[1] + Math.sin(ang) * r]);
            }
            return out;
        }
        return null;
    }

    // 2D polygon boolean difference (subj \ clip) for Merge Paths Subtract.
    function nlSubtractPoly(subjIn, clipIn) {
        var subj = nlContourInfo(subjIn).area < 0 ? nlReverseContour(subjIn) : subjIn.slice(0);
        var clipPos = nlContourInfo(clipIn).area < 0 ? nlReverseContour(clipIn) : clipIn.slice(0);
        // Infinitesimal perturbation avoids vertex-on-edge degeneracies (e.g. circle vertex at y=rect.bottom).
        var clipPert = [], pi;
        for (pi = 0; pi < clipPos.length; pi++) clipPert.push([clipPos[pi][0] + 0.0013, clipPos[pi][1] + 0.0017]);
        var clipRev = nlReverseContour(clipPert);
        var sN = subj.length, cN = clipRev.length, i, j;

        function segIsect(ax, ay, bx, by, cx, cy, dx, dy) {
            var rX = bx - ax, rY = by - ay, sX = dx - cx, sY = dy - cy;
            var den = rX * sY - rY * sX;
            if (Math.abs(den) < 1e-9) return null;
            var qpx = cx - ax, qpy = cy - ay;
            var t = (qpx * sY - qpy * sX) / den, u = (qpx * rY - qpy * rX) / den;
            if (t > 1e-6 && t < 1 - 1e-6 && u > 1e-6 && u < 1 - 1e-6) return { t: t, u: u, x: ax + t * rX, y: ay + t * rY };
            return null;
        }

        var sEdges = [], cEdges = [], isects = [];
        for (i = 0; i < sN; i++) sEdges.push([]);
        for (j = 0; j < cN; j++) cEdges.push([]);
        for (i = 0; i < sN; i++) {
            var a1 = subj[i], a2 = subj[(i + 1) % sN];
            for (j = 0; j < cN; j++) {
                var b1 = clipRev[j], b2 = clipRev[(j + 1) % cN];
                var hit = segIsect(a1[0], a1[1], a2[0], a2[1], b1[0], b1[1], b2[0], b2[1]);
                if (!hit) continue;
                var node = { x: hit.x, y: hit.y, entering: false, visited: false, sIdx: -1, cIdx: -1, ts: hit.t, tc: hit.u };
                isects.push(node);
                sEdges[i].push(node);
                cEdges[j].push(node);
            }
        }
        if (isects.length < 2) {
            if (nlPointInContour(clipPert[0][0], clipPert[0][1], subj)) return [subj, clipRev];
            if (nlPointInContour(subj[0][0], subj[0][1], clipPert)) return [];
            return [subj];
        }

        var sList = [], cList = [];
        for (i = 0; i < sN; i++) {
            sList.push({ x: subj[i][0], y: subj[i][1], isIsect: false, sIdx: sList.length });
            sEdges[i].sort(function (a, b) { return a.ts - b.ts; });
            var prevPt = subj[i];
            for (j = 0; j < sEdges[i].length; j++) {
                var nd = sEdges[i][j];
                var midX = (prevPt[0] + nd.x) * 0.5, midY = (prevPt[1] + nd.y) * 0.5;
                nd.entering = !nlPointInContour(midX, midY, clipPert);
                nd.sIdx = sList.length;
                sList.push(nd);
                prevPt = [nd.x, nd.y];
            }
        }
        for (i = 0; i < cN; i++) {
            cList.push({ x: clipRev[i][0], y: clipRev[i][1], isIsect: false, cIdx: cList.length });
            cEdges[i].sort(function (a, b) { return a.tc - b.tc; });
            for (j = 0; j < cEdges[i].length; j++) { cEdges[i][j].cIdx = cList.length; cList.push(cEdges[i][j]); }
        }
        for (i = 0; i < isects.length; i++) isects[i].isIsect = true;

        var out = [];
        for (i = 0; i < isects.length; i++) {
            var start = isects[i];
            if (start.visited || start.entering) continue; // start on an EXIT from clip (entering free space)
            var poly = [], cur = start, onSubj = true, guard = 0;
            while (guard++ < sList.length + cList.length + 10) {
                cur.visited = true;
                poly.push([cur.x, cur.y]);
                if (onSubj) {
                    cur = sList[(cur.sIdx + 1) % sList.length];
                    if (cur === start) break;
                    if (cur.isIsect && cur.entering) onSubj = false;
                } else {
                    cur = cList[(cur.cIdx + 1) % cList.length];
                    if (cur === start) break;
                    if (cur.isIsect && !cur.entering) onSubj = true;
                }
            }
            if (poly.length >= 3) out.push(poly);
        }
        return out.length ? out : [subj];
    }

    function extractVectorPaths(L, t) {
        var root = null;
        try { root = L.property("ADBE Root Vectors Group"); } catch (e) {}
        if (!root) return null;
        function walk(container, parentM) {
            var localOut = [], count = 0;
            try { count = container.numProperties || 0; } catch (e) { return localOut; }
            for (var i = 1; i <= count; i++) {
                var p = container.property(i);
                if (!p || p.enabled === false) continue;
                var match = p.matchName;
                if (match === "ADBE Vector Group") {
                    var contents = p.property("ADBE Vectors Group");
                    if (contents) {
                        var sub = walk(contents, matMul(parentM, groupMatrix(p, t)));
                        for (var k = 0; k < sub.length; k++) localOut.push(sub[k]);
                    }
                } else if (match === "ADBE Vector Shape - Group") {
                    var sp = p.property("ADBE Vector Shape");
                    if (sp) { var pts = flattenShape(sp.valueAtTime(t, false)); if (pts) localOut.push(transformPointList(pts, parentM)); }
                } else if (match === "ADBE Vector Shape - Rect" || match === "ADBE Vector Shape - Ellipse" || match === "ADBE Vector Shape - Star") {
                    var pp = parametricPoints(p, t);
                    if (pp) localOut.push(transformPointList(pp, parentM));
                } else if (match === "ADBE Vector Filter - Merge" && localOut.length >= 2) {
                    var mode = 1;
                    try { var mp = p.property("ADBE Vector Merge Type"); if (mp) mode = mp.valueAtTime(t, false); } catch (e2) {}
                    if (mode === 4) { // Subtract: first minus subsequent
                        var base = [localOut[0]];
                        for (var ci = 1; ci < localOut.length; ci++) {
                            var nextBase = [];
                            for (var bi = 0; bi < base.length; bi++) {
                                var res = nlSubtractPoly(base[bi], localOut[ci]);
                                for (var ri = 0; ri < res.length; ri++) nextBase.push(res[ri]);
                            }
                            base = nextBase;
                        }
                        localOut = base;
                    }
                } else if (match === "ADBE Vectors Group" || match === "ADBE Root Vectors Group") {
                    var sub2 = walk(p, parentM);
                    for (var k2 = 0; k2 < sub2.length; k2++) localOut.push(sub2[k2]);
                }
            }
            return localOut;
        }
        var out = walk(root, [1, 0, 0, 1, 0, 0]);
        return out.length ? out : null;
    }

    function extractMaskPaths(L, t) {
        var mp = null;
        try { mp = L.property("ADBE Mask Parade"); } catch (e) {}
        if (!mp) return null;
        var out = [], count = mp.numProperties || 0;
        for (var i = 1; i <= count; i++) {
            var mask = mp.property(i);
            if (!mask || mask.enabled === false) continue;
            var sp = null;
            try { sp = mask.property("ADBE Mask Shape"); } catch (e2) {}
            if (!sp) continue;
            var pts = flattenShape(sp.valueAtTime(t, false));
            if (pts) out.push(pts);
        }
        return out.length ? out : null;
    }

    function readShapePose(L, t) {
        var raw = null;
        try { if (isShapeLayer(L)) raw = extractVectorPaths(L, t); } catch (e) {}
        if (!raw) { try { raw = extractMaskPaths(L, t); } catch (e2) {} }
        if (!raw || !raw.length) return null;
        var infoLayer = nlAnalyzeContours(raw);
        if (!infoLayer || infoLayer.area < 0.5) return null;
        var m = layerWorldMatrix(L, t), compContours = [], i, j;
        for (i = 0; i < infoLayer.contours.length; i++) compContours.push(transformPointList(infoLayer.contours[i], m));
        var infoComp = nlAnalyzeContours(compContours);
        if (!infoComp || infoComp.area < 0.5) return null;
        var angle = Math.atan2(m[1], m[0]), c = Math.cos(-angle), s = Math.sin(-angle);
        var local = [], minx = 1e18, maxx = -1e18, miny = 1e18, maxy = -1e18;
        for (i = 0; i < infoComp.contours.length; i++) {
            var contour = infoComp.contours[i], q = [];
            for (j = 0; j < contour.length; j++) {
                var dx = contour[j][0] - infoComp.cx, dy = contour[j][1] - infoComp.cy;
                var lx = dx * c - dy * s, ly = dx * s + dy * c;
                q.push([lx, ly]);
                if (lx < minx) minx = lx; if (lx > maxx) maxx = lx;
                if (ly < miny) miny = ly; if (ly > maxy) maxy = ly;
            }
            local.push(q);
        }
        return {
            x: infoComp.cx, y: infoComp.cy, a: angle,
            hw: Math.max(0.5, (maxx - minx) / 2), hh: Math.max(0.5, (maxy - miny) / 2),
            poly: local, refLocal: [infoLayer.cx, infoLayer.cy], area: infoComp.area, shape: true
        };
    }

    function readBodyPose(L, t) {
        var sp = readShapePose(L, t);
        return sp ? sp : readPose(L, t);
    }

    function refPoseAt(L, t, refLocal) {
        var m = layerWorldMatrix(L, t), p = matApply(m, refLocal[0], refLocal[1]);
        return { x: p[0], y: p[1], a: Math.atan2(m[1], m[0]) };
    }

    function bodyProps(L) {
        var out = { pos: [], rot: null };
        try {
            var tr = L.property("ADBE Transform Group");
            if (!tr) return out;
            var pos = tr.property("ADBE Position");
            if (pos && pos.dimensionsSeparated) {
                var p0 = tr.property("ADBE Position_0"), p1 = tr.property("ADBE Position_1");
                if (p0) out.pos.push(p0);
                if (p1) out.pos.push(p1);
            } else if (pos) out.pos.push(pos);
            out.rot = tr.property("ADBE Rotate Z");
        } catch (e) {}
        return out;
    }

    function clearKeysInRange(prop, t0, t1) {
        if (!prop) return 0;
        var n = 0;
        try {
            for (var i = prop.numKeys; i >= 1; i--) {
                var kt = prop.keyTime(i);
                if (kt >= t0 - 1e-5 && kt <= t1 + 1e-5) { prop.removeKey(i); n++; }
            }
        } catch (e) {}
        return n;
    }

    function writePoseAt(comp, L, t, x, y, rotationDeg, setRotation, refLocal) {
        var tr = L.property("ADBE Transform Group");
        if (!tr) return;
        var rot = tr.property("ADBE Rotate Z");
        if (setRotation && rot) rot.setValueAtTime(t, rotationDeg);
        var ref = refLocal;
        if (!ref) { var rect = layerRect(L, t); ref = [rect.left + rect.width / 2, rect.top + rect.height / 2]; }
        var ap = tr.property("ADBE Anchor Point");
        var anchorLocal = ap ? ap.valueAtTime(t, false) : [0, 0, 0];
        var m = layerWorldMatrix(L, t);
        var cComp = matApply(m, ref[0], ref[1]);
        var aComp = matApply(m, anchorLocal[0], anchorLocal[1]);
        var target = [x - (cComp[0] - aComp[0]), y - (cComp[1] - aComp[1])];
        var ppos = compToParent(L, target, t);
        var pos = tr.property("ADBE Position");
        if (pos && pos.dimensionsSeparated) {
            var p0 = tr.property("ADBE Position_0"), p1 = tr.property("ADBE Position_1");
            if (p0) p0.setValueAtTime(t, ppos[0]);
            if (p1) p1.setValueAtTime(t, ppos[1]);
        } else if (pos) {
            var old = pos.valueAtTime(t, false), val = [ppos[0], ppos[1]];
            if (old && old.length > 2) val.push(old[2]);
            pos.setValueAtTime(t, val);
        }
    }

    // ------------------------------------------------------------------ physics engine
    // ==BEGIN ENGINE==

    function nlContourInfo(pts) {
        var n = pts.length, area = 0, cx = 0, cy = 0, I = 0, i, j;
        if (n < 3) return { area: 0, cx: 0, cy: 0, I: 0 };
        for (i = 0; i < n; i++) {
            j = (i + 1) % n;
            var x1 = pts[i][0], y1 = pts[i][1], x2 = pts[j][0], y2 = pts[j][1];
            var cr = x1 * y2 - x2 * y1;
            area += cr;
            cx += (x1 + x2) * cr;
            cy += (y1 + y2) * cr;
            I += cr * (x1 * x1 + x1 * x2 + x2 * x2 + y1 * y1 + y1 * y2 + y2 * y2);
        }
        area *= 0.5;
        if (Math.abs(area) < 1e-9) return { area: 0, cx: 0, cy: 0, I: 0 };
        return { area: area, cx: cx / (6 * area), cy: cy / (6 * area), I: I / 12 };
    }

    function nlPolyInfo(contours) {
        var area = 0, mx = 0, my = 0, I = 0, i, info;
        for (i = 0; i < contours.length; i++) {
            info = nlContourInfo(contours[i]);
            area += info.area; mx += info.cx * info.area; my += info.cy * info.area; I += info.I;
        }
        if (Math.abs(area) < 1e-6) return { area: 0, cx: 0, cy: 0, I: 0 };
        var cx = mx / area, cy = my / area;
        return { area: area, cx: cx, cy: cy, I: I - area * (cx * cx + cy * cy) };
    }

    function nlPointInContour(px, py, pts) {
        var inside = false, n = pts.length, i, j;
        for (i = 0, j = n - 1; i < n; j = i++) {
            var xi = pts[i][0], yi = pts[i][1], xj = pts[j][0], yj = pts[j][1];
            if (((yi > py) !== (yj > py)) && (px < (xj - xi) * (py - yi) / (yj - yi) + xi)) inside = !inside;
        }
        return inside;
    }

    function nlPointInContours(px, py, contours) {
        var inside = false, i, j, pts, n;
        for (i = 0; i < contours.length; i++) {
            pts = contours[i]; n = pts.length;
            for (j = 0; j < n; j++) {
                var k = (j + 1) % n;
                var xi = pts[j][0], yi = pts[j][1], xk = pts[k][0], yk = pts[k][1];
                if (((yi > py) !== (yk > py)) && (px < (xk - xi) * (py - yi) / (yk - yi) + xi)) inside = !inside;
            }
        }
        return inside;
    }

    function nlNearestEdge(px, py, contours) {
        var best = 1e18, bx = 0, by = 0, nx = 0, ny = 0, i, j;
        for (i = 0; i < contours.length; i++) {
            var pts = contours[i], n = pts.length;
            if (n < 2) continue;
            for (j = 0; j < n; j++) {
                var k = (j + 1) % n, x1 = pts[j][0], y1 = pts[j][1], x2 = pts[k][0], y2 = pts[k][1];
                var dx = x2 - x1, dy = y2 - y1, len2 = dx * dx + dy * dy;
                if (len2 < 1e-12) continue;
                var t = clamp(((px - x1) * dx + (py - y1) * dy) / len2, 0, 1);
                var qx = x1 + t * dx, qy = y1 + t * dy;
                var d2 = (px - qx) * (px - qx) + (py - qy) * (py - qy);
                if (d2 < best) { best = d2; bx = qx; by = qy; var len = Math.sqrt(len2); nx = dy / len; ny = -dx / len; }
            }
        }
        return best > 1e17 ? null : { x: bx, y: by, nx: nx, ny: ny, depth: Math.sqrt(best) };
    }

    function nlReverseContour(pts) {
        var out = [], i;
        for (i = pts.length - 1; i >= 0; i--) out.push([pts[i][0], pts[i][1]]);
        return out;
    }

    function nlAnalyzeContours(raw) {
        var contours = [], infos = [], i, j;
        for (i = 0; i < raw.length; i++) {
            var src = raw[i], pts = [];
            for (j = 0; j < src.length; j++) pts.push([src[j][0], src[j][1]]);
            if (pts.length > 2 && dist2(pts[0][0], pts[0][1], pts[pts.length - 1][0], pts[pts.length - 1][1]) < 0.01) pts.pop();
            // Strip collinear vertices so ear-clipping never stalls on flat edges.
            if (pts.length > 3) {
                var clean = [];
                for (j = 0; j < pts.length; j++) {
                    var prev = pts[(j + pts.length - 1) % pts.length], cur = pts[j], next = pts[(j + 1) % pts.length];
                    if (Math.abs((cur[0] - prev[0]) * (next[1] - prev[1]) - (cur[1] - prev[1]) * (next[0] - prev[0])) > 1e-4) {
                        clean.push(cur);
                    }
                }
                if (clean.length >= 3) pts = clean;
            }
            if (pts.length >= 3) contours.push(pts);
        }
        if (!contours.length) return null;
        for (i = 0; i < contours.length; i++) {
            var test = contours[i][0], depth = 0;
            for (j = 0; j < contours.length; j++) if (i !== j && nlPointInContour(test[0], test[1], contours[j])) depth++;
            var info = nlContourInfo(contours[i]), isHole = (depth % 2) === 1;
            if ((isHole && info.area > 0) || (!isHole && info.area < 0)) {
                contours[i] = nlReverseContour(contours[i]);
                info = nlContourInfo(contours[i]);
            }
            infos.push(info);
        }
        var area = 0, mx = 0, my = 0, I = 0;
        for (i = 0; i < infos.length; i++) { area += infos[i].area; mx += infos[i].cx * infos[i].area; my += infos[i].cy * infos[i].area; I += infos[i].I; }
        if (Math.abs(area) < 1e-6) return null;
        var cx = mx / area, cy = my / area;
        return { contours: contours, area: area, cx: cx, cy: cy, I: I - area * (cx * cx + cy * cy) };
    }

    // ------------------------------------------------------------------ triangulation

    function nlTriArea(a, b, c) { return (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]); }
    function nlPointInTri(p, a, b, c) {
        var d1 = nlTriArea(p, a, b), d2 = nlTriArea(p, b, c), d3 = nlTriArea(p, c, a);
        return !((d1 < 0 || d2 < 0 || d3 < 0) && (d1 > 0 || d2 > 0 || d3 > 0));
    }

    function nlEarClip(pts) {
        var idx = [], i, tris = [], guard = 0, maxGuard = pts.length * pts.length + 16;
        for (i = 0; i < pts.length; i++) idx.push(i);
        while (idx.length > 3 && guard++ < maxGuard) {
            var earFound = false;
            for (i = 0; i < idx.length; i++) {
                var i0 = idx[(i + idx.length - 1) % idx.length], i1 = idx[i], i2 = idx[(i + 1) % idx.length];
                var a = pts[i0], b = pts[i1], c = pts[i2];
                if (nlTriArea(a, b, c) <= 1e-9) continue;
                var contains = false;
                for (var k = 0; k < idx.length; k++) {
                    var ik = idx[k];
                    if (ik === i0 || ik === i1 || ik === i2) continue;
                    var v = pts[ik];
                    if ((v[0] === a[0] && v[1] === a[1]) || (v[0] === b[0] && v[1] === b[1]) || (v[0] === c[0] && v[1] === c[1])) continue;
                    if (nlPointInTri(v, a, b, c)) { contains = true; break; }
                }
                if (contains) continue;
                tris.push([a, b, c]); idx.splice(i, 1); earFound = true; break;
            }
            if (!earFound) break;
        }
        if (idx.length === 3) tris.push([pts[idx[0]], pts[idx[1]], pts[idx[2]]]);
        return tris;
    }

    function nlBridgeBlocked(p, q, contour) {
        for (var i = 0; i < contour.length; i++) {
            var a = contour[i], b = contour[(i + 1) % contour.length];
            if (nlTriArea(p, q, a) * nlTriArea(p, q, b) < -1e-9 && nlTriArea(a, b, p) * nlTriArea(a, b, q) < -1e-9) return true;
        }
        return false;
    }

    function nlBridgeHoles(outer, holes) {
        var poly = outer.slice(0), left = holes.slice(0), i, j, k;
        function maxX(c) { var m = 0; for (var n = 1; n < c.length; n++) if (c[n][0] > c[m][0]) m = n; return m; }
        left.sort(function (a, b) { return b[maxX(b)][0] - a[maxX(a)][0]; });
        while (left.length) {
            var hole = left.shift(), h = maxX(hole), M = hole[h], best = -1, bestD = 1e18;
            for (i = 0; i < poly.length; i++) {
                var P = poly[i], d = dist2(M[0], M[1], P[0], P[1]);
                if (d >= bestD) continue;
                var prev = poly[(i + poly.length - 1) % poly.length], next = poly[(i + 1) % poly.length];
                var in1 = nlTriArea(prev, P, M) > 0, in2 = nlTriArea(P, next, M) > 0;
                if (nlTriArea(prev, P, next) >= 0 ? !(in1 && in2) : !(in1 || in2)) continue;
                var blocked = nlBridgeBlocked(M, P, poly) || nlBridgeBlocked(M, P, hole);
                for (k = 0; k < left.length && !blocked; k++) blocked = nlBridgeBlocked(M, P, left[k]);
                if (!blocked) { best = i; bestD = d; }
            }
            if (best < 0) continue;
            var joined = poly.slice(0, best + 1);
            for (j = 0; j <= hole.length; j++) joined.push(hole[(h + j) % hole.length]);
            joined.push(poly[best]);
            poly = joined.concat(poly.slice(best + 1));
        }
        return poly;
    }

    function nlTriangulate(contours) {
        var tris = [], outers = [], holes = [], i, j, t;
        for (i = 0; i < contours.length; i++) {
            var area = nlContourInfo(contours[i]).area;
            if (area > 0) outers.push({ pts: contours[i], area: area, holes: [] });
            else if (area < 0) holes.push(contours[i]);
        }
        for (i = 0; i < holes.length; i++) {
            var owner = null;
            for (j = 0; j < outers.length; j++) {
                if (nlPointInContour(holes[i][0][0], holes[i][0][1], outers[j].pts) && (!owner || outers[j].area < owner.area)) owner = outers[j];
            }
            if (owner) owner.holes.push(holes[i]);
        }
        for (i = 0; i < outers.length; i++) {
            var part = nlEarClip(nlBridgeHoles(outers[i].pts, outers[i].holes));
            for (t = 0; t < part.length; t++) tris.push(part[t]);
        }
        return tris;
    }

    function nlIsConvex(pts) {
        var n = pts.length;
        if (n < 3) return false;
        for (var i = 0; i < n; i++) {
            if (nlTriArea(pts[i], pts[(i + 1) % n], pts[(i + 2) % n]) < -1e-5) return false;
        }
        return true;
    }

    function nlMarkTriEdges(tris, contours) {
        var edges = [], c, i, k;
        for (c = 0; c < contours.length; c++) {
            var pts = contours[c], n = pts.length;
            for (i = 0; i < n; i++) edges.push([pts[i], pts[(i + 1) % n]]);
        }
        function isBoundary(p, q) {
            for (var e = 0; e < edges.length; e++) {
                var a = edges[e][0], b = edges[e][1];
                if ((dist2(p[0], p[1], a[0], a[1]) < 0.05 && dist2(q[0], q[1], b[0], b[1]) < 0.05) ||
                    (dist2(p[0], p[1], b[0], b[1]) < 0.05 && dist2(q[0], q[1], a[0], a[1]) < 0.05)) return true;
            }
            return false;
        }
        for (k = 0; k < tris.length; k++) {
            var t = tris[k];
            var m = (isBoundary(t[0], t[1]) ? 1 : 0) | (isBoundary(t[1], t[2]) ? 2 : 0) | (isBoundary(t[2], t[0]) ? 4 : 0);
            t.mask = m || 7;
        }
        return tris;
    }

    function nlBody(o) {
        var b = {};
        b.id = o.id;
        b.layer = o.layer || null;
        b.bodyType = o.bodyType || (o.staticBody ? "static" : "dynamic");
        b.x = o.x; b.y = o.y; b.a = o.a || 0;
        b.vx = o.vx || 0; b.vy = o.vy || 0; b.w = o.w || 0;
        b.hw = Math.max(0.5, o.hw); b.hh = Math.max(0.5, o.hh);
        b.density = o.density || 1;
        b.restitution = o.restitution === undefined ? 0.3 : o.restitution;
        b.friction = o.friction === undefined ? 0.5 : o.friction;
        b.gravScale = o.gravScale === undefined ? 1 : o.gravScale;
        b.colGroup = o.colGroup || 0;
        b.wakeThreshold = o.wakeThreshold === undefined ? 12 : o.wakeThreshold;

        b.isStatic = (b.bodyType === "static" || b.bodyType === "kinematic");
        b.staticBody = b.isStatic;
        b.isKinematic = (b.bodyType === "kinematic");
        b.isSensor = (b.bodyType === "sensor");
        b.isAematic = (b.bodyType === "aematic");
        b.awake = (b.bodyType !== "dormant");
        b.portalCooldown = 0;
        b.aematicStiff = o.aematicStiff || 45;
        b.aematicDamp = o.aematicDamp || 0.35;
        b.targetX = b.x; b.targetY = b.y; b.targetA = b.a;

        b.poly = null;
        b.convex = [[-b.hw, -b.hh], [b.hw, -b.hh], [b.hw, b.hh], [-b.hw, b.hh]];
        var bt0 = [[-b.hw, -b.hh], [b.hw, -b.hh], [b.hw, b.hh]]; bt0.mask = 3;
        var bt1 = [[-b.hw, -b.hh], [b.hw, b.hh], [-b.hw, b.hh]]; bt1.mask = 6;
        b.boxTris = [bt0, bt1];
        if (o.poly && o.poly.length) {
            var info = nlPolyInfo(o.poly);
            if (info.area > 0.5 && info.I > 0) {
                b.poly = o.poly;
                b.convex = (o.poly.length === 1 && nlIsConvex(o.poly[0])) ? o.poly[0] : null;
                b.tris = nlMarkTriEdges(nlTriangulate(o.poly), o.poly);
                b.polyArea = info.area;
                b.mass = (b.isStatic || b.isSensor) ? 0 : Math.max(0.0001, b.density * info.area / 10000);
                b.invMass = (b.isStatic || b.isSensor) ? 0 : 1 / b.mass;
                b.I = (b.isStatic || b.isSensor) ? 0 : b.mass * info.I / info.area;
                b.invI = (b.isStatic || b.isSensor) ? 0 : 1 / b.I;
                var minx = 1e18, maxx = -1e18, miny = 1e18, maxy = -1e18, i, j;
                for (i = 0; i < o.poly.length; i++) for (j = 0; j < o.poly[i].length; j++) {
                    var px = o.poly[i][j][0], py = o.poly[i][j][1];
                    if (px < minx) minx = px; if (px > maxx) maxx = px;
                    if (py < miny) miny = py; if (py > maxy) maxy = py;
                }
                b.hw = Math.max(0.5, (maxx - minx) / 2);
                b.hh = Math.max(0.5, (maxy - miny) / 2);
                var rt0 = [[-b.hw, -b.hh], [b.hw, -b.hh], [b.hw, b.hh]]; rt0.mask = 3;
                var rt1 = [[-b.hw, -b.hh], [b.hw, b.hh], [-b.hw, b.hh]]; rt1.mask = 6;
                b.boxTris = [rt0, rt1];
                if (!b.tris || !b.tris.length) b.tris = b.boxTris;
                b.grounded = false;
            b.inContact = false;
                return b;
            }
        }
        var w = b.hw * 2, h = b.hh * 2;
        b.mass = (b.isStatic || b.isSensor) ? 0 : Math.max(0.0001, b.density * w * h / 10000);
        b.invMass = (b.isStatic || b.isSensor) ? 0 : 1 / b.mass;
        b.I = (b.isStatic || b.isSensor) ? 0 : b.mass * (w * w + h * h) / 12;
        b.invI = (b.isStatic || b.isSensor) ? 0 : 1 / b.I;
        b.grounded = false;
        return b;
    }

    function nlSetBodyDynamic(b) {
        if (!b || b.bodyType === "dynamic") return;
        b.bodyType = "dynamic";
        b.isStatic = false;
        b.staticBody = false;
        b.isKinematic = false;
        b.isSensor = false;
        b.isAematic = false;
        b.awake = true;
        var area = b.polyArea || (b.hw * 2 * b.hh * 2);
        b.mass = Math.max(0.0001, b.density * area / 10000);
        b.invMass = 1 / b.mass;
        if (!b.I || b.I <= 0) {
            var w = b.hw * 2, h = b.hh * 2;
            b.I = b.mass * (w * w + h * h) / 12;
        }
        b.invI = 1 / b.I;
    }

    function nlWorld(w, h) {
        return {
            width: w, height: h, bodies: [], joints: [], noCollide: {},
            grenades: [], portals: [], triggers: [],
            gravityX: 0, gravityY: 980, airDrag: 0, timeScale: 1,
            wallTop: true, wallBottom: true, wallLeft: true, wallRight: true,
            collisions: true, water: null, substeps: 6, iterations: 10, rounds: 2,
            simTime: 0
        };
    }

    function nlRotX(x, y, a) { var c = Math.cos(a), s = Math.sin(a); return x * c - y * s; }
    function nlRotY(x, y, a) { var c = Math.cos(a), s = Math.sin(a); return x * s + y * c; }

    function nlCorners(b) {
        var c = Math.cos(b.a), s = Math.sin(b.a);
        var ax = c * b.hw, ay = s * b.hw, bx = -s * b.hh, by = c * b.hh;
        return [
            [b.x - ax - bx, b.y - ay - by], [b.x + ax - bx, b.y + ay - by],
            [b.x + ax + bx, b.y + ay + by], [b.x - ax + bx, b.y - ay + by]
        ];
    }

    function nlPointInBox(px, py, b) {
        var dx = px - b.x, dy = py - b.y, c = Math.cos(b.a), s = Math.sin(b.a);
        return Math.abs(dx * c + dy * s) <= b.hw + 0.6 && Math.abs(-dx * s + dy * c) <= b.hh + 0.6;
    }

    function nlWorldContours(b) {
        if (!b.poly) return [nlCorners(b)];
        var out = [], c = Math.cos(b.a), s = Math.sin(b.a), i, j, contour, p, q;
        for (i = 0; i < b.poly.length; i++) {
            contour = b.poly[i]; q = [];
            for (j = 0; j < contour.length; j++) { p = contour[j]; q.push([b.x + p[0] * c - p[1] * s, b.y + p[0] * s + p[1] * c]); }
            out.push(q);
        }
        return out;
    }

    function nlWorldPoints(b) {
        if (!b.poly) return nlCorners(b);
        var out = [], c = Math.cos(b.a), s = Math.sin(b.a), i, j, contour, p;
        for (i = 0; i < b.poly.length; i++) {
            contour = b.poly[i];
            for (j = 0; j < contour.length; j++) { p = contour[j]; out.push([b.x + p[0] * c - p[1] * s, b.y + p[0] * s + p[1] * c]); }
        }
        return out;
    }

    function nlSubmerged(b, water) {
        if (!water || !water.on) return 0;
        var top, bottom;
        if (b.poly) {
            var pts = nlWorldPoints(b);
            top = 1e18; bottom = -1e18;
            for (var k = 0; k < pts.length; k++) {
                if (pts[k][1] < top) top = pts[k][1];
                if (pts[k][1] > bottom) bottom = pts[k][1];
            }
        } else {
            var s = Math.abs(Math.sin(b.a)), c = Math.abs(Math.cos(b.a));
            var halfY = s * b.hw + c * b.hh;
            top = b.y - halfY; bottom = b.y + halfY;
        }
        var a = Math.max(top, water.y), z = Math.min(bottom, water.bottom);
        if (z <= a) return 0;
        return clamp((z - a) / Math.max(0.001, bottom - top), 0, 1);
    }

    function nlIntegrate(world, h) {
        var i, b;
        for (i = 0; i < world.bodies.length; i++) {
            b = world.bodies[i];
            if (b.portalCooldown > 0) b.portalCooldown--;
            if (b.isStatic || b.isSensor || !b.awake) continue;
            b.grounded = false;
            b.inContact = false;
            var gx = world.gravityX * b.gravScale, gy = world.gravityY * b.gravScale;
            if (world.water && world.water.on) {
                var frac = nlSubmerged(b, world.water);
                if (frac > 0) {
                    var ratio = world.water.density / Math.max(0.05, b.density);
                    var k = 1 - ratio * frac;
                    gx *= k; gy *= k;
                    var wd = 1 / (1 + world.water.drag * frac * h);
                    b.vx *= wd; b.vy *= wd; b.w *= wd;
                }
            }
            b.gEff = Math.sqrt(gx * gx + gy * gy);
            if (world.airDrag > 0) {
                var ad = 1 / (1 + world.airDrag * h);
                b.vx *= ad; b.vy *= ad; b.w *= ad;
            }
            if (b.isAematic) {
                // Spring-damper attraction toward the layer's keyframed pose.
                var kLin = b.aematicStiff * 12;
                var cLin = 2 * b.aematicDamp * Math.sqrt(kLin);
                var ax = kLin * (b.targetX - b.x) - cLin * b.vx;
                var ay = kLin * (b.targetY - b.y) - cLin * b.vy;
                b.vx += ax * h;
                b.vy += ay * h;
                if (b.invI > 0) {
                    var kAng = b.aematicStiff * 12;
                    var cAng = 2 * b.aematicDamp * Math.sqrt(kAng);
                    var aw = kAng * angleDiff(b.targetA, b.a) - cAng * b.w;
                    b.w += aw * h;
                }
            }
            b.vx += gx * h;
            b.vy += gy * h;
            if (!isFinite(b.vx) || !isFinite(b.vy)) { b.vx = 0; b.vy = 0; }
            b.vx = clamp(b.vx, -40000, 40000);
            b.vy = clamp(b.vy, -40000, 40000);
            b.w = clamp(b.w, -80, 80);
            b.x += b.vx * h;
            b.y += b.vy * h;
            b.a += b.w * h;
        }
    }

    function nlAABB(b) {
        if (b.poly) {
            var pts = nlWorldPoints(b), i, minx = 1e18, maxx = -1e18, miny = 1e18, maxy = -1e18;
            for (i = 0; i < pts.length; i++) {
                if (pts[i][0] < minx) minx = pts[i][0]; if (pts[i][0] > maxx) maxx = pts[i][0];
                if (pts[i][1] < miny) miny = pts[i][1]; if (pts[i][1] > maxy) maxy = pts[i][1];
            }
            return { x0: minx, x1: maxx, y0: miny, y1: maxy };
        }
        var c = Math.abs(Math.cos(b.a)), s = Math.abs(Math.sin(b.a));
        var ex = c * b.hw + s * b.hh, ey = s * b.hw + c * b.hh;
        return { x0: b.x - ex, x1: b.x + ex, y0: b.y - ey, y1: b.y + ey };
    }

    function nlSegHit(p1x, p1y, p2x, p2y, p3x, p3y, p4x, p4y) {
        var d1x = p2x - p1x, d1y = p2y - p1y, d2x = p4x - p3x, d2y = p4y - p3y;
        var den = d1x * d2y - d1y * d2x;
        if (Math.abs(den) < 1e-9) return null;
        var rx = p3x - p1x, ry = p3y - p1y;
        var t = (rx * d2y - ry * d2x) / den, u = (rx * d1y - ry * d1x) / den;
        if (t >= -1e-6 && t <= 1 + 1e-6 && u >= -1e-6 && u <= 1 + 1e-6) return [p1x + t * d1x, p1y + t * d1y];
        return null;
    }

    function nlSupport(b, nx, ny) {
        var c = Math.cos(b.a), s = Math.sin(b.a);
        var sx = (nx * c + ny * s) >= 0 ? b.hw : -b.hw;
        var sy = (-nx * s + ny * c) >= 0 ? b.hh : -b.hh;
        return [b.x + sx * c - sy * s, b.y + sx * s + sy * c];
    }

    function nlCollide(A, B) {
        var dx = B.x - A.x, dy = B.y - A.y;
        var ca = Math.cos(A.a), sa = Math.sin(A.a), cb = Math.cos(B.a), sb = Math.sin(B.a);
        var axes = [[ca, sa], [-sa, ca], [cb, sb], [-sb, cb]], minOverlap = 1e9, nx = 0, ny = 0, i;
        for (i = 0; i < 4; i++) {
            var ax = axes[i][0], ay = axes[i][1];
            var ra = A.hw * Math.abs(ax * ca + ay * sa) + A.hh * Math.abs(-ax * sa + ay * ca);
            var rb = B.hw * Math.abs(ax * cb + ay * sb) + B.hh * Math.abs(-ax * sb + ay * cb);
            var overlap = ra + rb - Math.abs(dx * ax + dy * ay);
            if (overlap <= 0.0001) return null;
            if (overlap < minOverlap) {
                minOverlap = overlap; nx = ax; ny = ay;
                if (dx * nx + dy * ny < 0) { nx = -nx; ny = -ny; }
            }
        }
        var pts = [], k, l, cA = nlCorners(A), cB = nlCorners(B);
        for (k = 0; k < 4; k++) if (nlPointInBox(cA[k][0], cA[k][1], B)) pts.push(cA[k]);
        for (k = 0; k < 4; k++) if (nlPointInBox(cB[k][0], cB[k][1], A)) pts.push(cB[k]);
        if (pts.length === 0) {
            for (k = 0; k < 4 && pts.length < 4; k++) {
                var a1 = cA[k], a2 = cA[(k + 1) % 4];
                for (l = 0; l < 4 && pts.length < 4; l++) {
                    var hit = nlSegHit(a1[0], a1[1], a2[0], a2[1], cB[l][0], cB[l][1], cB[(l + 1) % 4][0], cB[(l + 1) % 4][1]);
                    if (hit) pts.push(hit);
                }
            }
        }
        if (pts.length === 0) {
            var pa = nlSupport(A, nx, ny), pb = nlSupport(B, -nx, -ny);
            pts.push([(pa[0] + pb[0]) / 2, (pa[1] + pb[1]) / 2]);
        }
        var uniq = [], j;
        for (k = 0; k < pts.length; k++) {
            var dup = false;
            for (j = 0; j < uniq.length; j++) if (dist2(pts[k][0], pts[k][1], uniq[j][0], uniq[j][1]) < 0.8) { dup = true; break; }
            if (!dup) uniq.push(pts[k]);
            if (uniq.length >= 6) break;
        }
        return { nx: nx, ny: ny, depth: minOverlap, points: uniq };
    }

    function nlTriSupport(tri, nx, ny) {
        var best = tri[0], bd = tri[0][0] * nx + tri[0][1] * ny;
        for (var i = 1; i < 3; i++) { var d = tri[i][0] * nx + tri[i][1] * ny; if (d > bd) { bd = d; best = tri[i]; } }
        return best;
    }

    function nlSATTri(ta, tb) {
        var axes = [], i, j, pts = [ta, tb];
        for (j = 0; j < 2; j++) {
            var tri = pts[j], mask = tri.mask || 7;
            for (i = 0; i < 3; i++) {
                var p = tri[i], q = tri[(i + 1) % 3], ex = q[0] - p[0], ey = q[1] - p[1], len = Math.sqrt(ex * ex + ey * ey);
                if (len > 1e-9) axes.push([ey / len, -ex / len, (mask & (1 << i)) !== 0]);
            }
        }
        var bestDepth = 1e18, bestAxis = null, fallbackDepth = 1e18, fallbackAxis = null;
        for (i = 0; i < axes.length; i++) {
            var nx = axes[i][0], ny = axes[i][1], isBound = axes[i][2], amin = 1e18, amax = -1e18, bmin = 1e18, bmax = -1e18, d;
            for (j = 0; j < 3; j++) {
                d = ta[j][0] * nx + ta[j][1] * ny; if (d < amin) amin = d; if (d > amax) amax = d;
                d = tb[j][0] * nx + tb[j][1] * ny; if (d < bmin) bmin = d; if (d > bmax) bmax = d;
            }
            var overlap = Math.min(amax, bmax) - Math.max(amin, bmin);
            if (overlap <= 0) return null;
            if (isBound && overlap < bestDepth) { bestDepth = overlap; bestAxis = [nx, ny]; }
            if (overlap < fallbackDepth) { fallbackDepth = overlap; fallbackAxis = [nx, ny]; }
        }
        if (!bestAxis) { bestAxis = fallbackAxis; bestDepth = fallbackDepth; }
        if (!bestAxis) return null;
        var ca = [(ta[0][0] + ta[1][0] + ta[2][0]) / 3, (ta[0][1] + ta[1][1] + ta[2][1]) / 3];
        var cb = [(tb[0][0] + tb[1][0] + tb[2][0]) / 3, (tb[0][1] + tb[1][1] + tb[2][1]) / 3];
        var nx2 = bestAxis[0], ny2 = bestAxis[1];
        if ((cb[0] - ca[0]) * nx2 + (cb[1] - ca[1]) * ny2 < 0) { nx2 = -nx2; ny2 = -ny2; }
        var pa = nlTriSupport(ta, nx2, ny2), pb = nlTriSupport(tb, -nx2, -ny2);
        var tx = -ny2, ty = nx2;
        var minTa = 1e18, maxTa = -1e18, minTb = 1e18, maxTb = -1e18, td;
        for (j = 0; j < 3; j++) {
            td = ta[j][0] * tx + ta[j][1] * ty; if (td < minTa) minTa = td; if (td > maxTa) maxTa = td;
            td = tb[j][0] * tx + tb[j][1] * ty; if (td < minTb) minTb = td; if (td > maxTb) maxTb = td;
        }
        var tPa = pa[0] * tx + pa[1] * ty, tPb = pb[0] * tx + pb[1] * ty;
        var tMid = (maxTa - minTa) >= (maxTb - minTb) ? clamp(tPb, minTa, maxTa) : clamp(tPa, minTb, maxTb);
        var nMid = ((pa[0] * nx2 + pa[1] * ny2) + (pb[0] * nx2 + pb[1] * ny2)) * 0.5;
        return { nx: nx2, ny: ny2, depth: bestDepth, x: tMid * tx + nMid * nx2, y: tMid * ty + nMid * ny2 };
    }

    function nlWorldTris(b) {
        var src = (b.tris && b.tris.length) ? b.tris : b.boxTris;
        if (!src) return null;
        var out = [], c = Math.cos(b.a), s = Math.sin(b.a), i, j, t, q;
        for (i = 0; i < src.length; i++) {
            t = src[i]; q = [];
            var minx = 1e18, maxx = -1e18, miny = 1e18, maxy = -1e18;
            for (j = 0; j < 3; j++) {
                var wx = b.x + t[j][0] * c - t[j][1] * s, wy = b.y + t[j][0] * s + t[j][1] * c;
                if (wx < minx) minx = wx; if (wx > maxx) maxx = wx;
                if (wy < miny) miny = wy; if (wy > maxy) maxy = wy;
                q.push([wx, wy]);
            }
            q.mask = t.mask || 7;
            q.x0 = minx; q.x1 = maxx; q.y0 = miny; q.y1 = maxy;
            out.push(q);
        }
        return out;
    }

    function nlSATConvex(A, B) {
        var ca = Math.cos(A.a), sa = Math.sin(A.a), cb = Math.cos(B.a), sb = Math.sin(B.a);
        var wa = [], wb = [], i, j, p;
        for (i = 0; i < A.convex.length; i++) { p = A.convex[i]; wa.push([A.x + p[0] * ca - p[1] * sa, A.y + p[0] * sa + p[1] * ca]); }
        for (i = 0; i < B.convex.length; i++) { p = B.convex[i]; wb.push([B.x + p[0] * cb - p[1] * sb, B.y + p[0] * sb + p[1] * cb]); }
        var bestDepth = 1e18, bestNx = 0, bestNy = 0;
        var polys = [wa, wb];
        for (var pi = 0; pi < 2; pi++) {
            var poly = polys[pi], pn = poly.length;
            for (i = 0; i < pn; i++) {
                var p1 = poly[i], p2 = poly[(i + 1) % pn];
                var ex = p2[0] - p1[0], ey = p2[1] - p1[1], len = Math.sqrt(ex * ex + ey * ey);
                if (len < 1e-9) continue;
                var nx = ey / len, ny = -ex / len;
                var amin = 1e18, amax = -1e18, bmin = 1e18, bmax = -1e18, d;
                for (j = 0; j < wa.length; j++) { d = wa[j][0] * nx + wa[j][1] * ny; if (d < amin) amin = d; if (d > amax) amax = d; }
                for (j = 0; j < wb.length; j++) { d = wb[j][0] * nx + wb[j][1] * ny; if (d < bmin) bmin = d; if (d > bmax) bmax = d; }
                var ov = Math.min(amax, bmax) - Math.max(amin, bmin);
                if (ov <= 0) return null;
                if (ov < bestDepth) { bestDepth = ov; bestNx = nx; bestNy = ny; }
            }
        }
        if ((B.x - A.x) * bestNx + (B.y - A.y) * bestNy < 0) { bestNx = -bestNx; bestNy = -bestNy; }
        var tx = -bestNy, ty = bestNx;
        var minTa = 1e18, maxTa = -1e18, minTb = 1e18, maxTb = -1e18;
        var pa = wa[0], maxPa = -1e18, pb = wb[0], maxPb = -1e18, dn, dt;
        for (j = 0; j < wa.length; j++) {
            dn = wa[j][0] * bestNx + wa[j][1] * bestNy;
            dt = wa[j][0] * tx + wa[j][1] * ty;
            if (dn > maxPa) { maxPa = dn; pa = wa[j]; }
            if (dt < minTa) minTa = dt; if (dt > maxTa) maxTa = dt;
        }
        for (j = 0; j < wb.length; j++) {
            dn = -(wb[j][0] * bestNx + wb[j][1] * bestNy);
            dt = wb[j][0] * tx + wb[j][1] * ty;
            if (dn > maxPb) { maxPb = dn; pb = wb[j]; }
            if (dt < minTb) minTb = dt; if (dt > maxTb) maxTb = dt;
        }
        var nMid = (maxPa - maxPb) * 0.5;
        var lo = Math.max(minTa, minTb), hi = Math.min(maxTa, maxTb);
        var contacts = [];
        if (hi - lo > 2.0) {
            // Collect up to 2 extreme points near the contact plane for flat-on-flat stability.
            var pts = [];
            for (j = 0; j < wa.length; j++) if (maxPa - (wa[j][0] * bestNx + wa[j][1] * bestNy) < 0.45) {
                dt = wa[j][0] * tx + wa[j][1] * ty;
                if (dt >= lo - 0.5 && dt <= hi + 0.5) pts.push([dt * tx + nMid * bestNx, dt * ty + nMid * bestNy]);
            }
            for (j = 0; j < wb.length; j++) if (maxPb + (wb[j][0] * bestNx + wb[j][1] * bestNy) < 0.45) {
                dt = wb[j][0] * tx + wb[j][1] * ty;
                if (dt >= lo - 0.5 && dt <= hi + 0.5) pts.push([dt * tx + nMid * bestNx, dt * ty + nMid * bestNy]);
            }
            if (pts.length >= 2) {
                pts.sort(function (u, v) { return (u[0] * tx + u[1] * ty) - (v[0] * tx + v[1] * ty); });
                contacts.push({ x: pts[0][0], y: pts[0][1], nx: bestNx, ny: bestNy, depth: bestDepth });
                if (dist2(pts[0][0], pts[0][1], pts[pts.length - 1][0], pts[pts.length - 1][1]) > 1.2) {
                    contacts.push({ x: pts[pts.length - 1][0], y: pts[pts.length - 1][1], nx: bestNx, ny: bestNy, depth: bestDepth });
                }
            }
        }
        if (!contacts.length) {
            var tPa = pa[0] * tx + pa[1] * ty, tPb = pb[0] * tx + pb[1] * ty;
            var tMid = (maxTa - minTa) >= (maxTb - minTb) ? clamp(tPb, minTa, maxTa) : clamp(tPa, minTb, maxTb);
            contacts.push({ x: tMid * tx + nMid * bestNx, y: tMid * ty + nMid * bestNy, nx: bestNx, ny: bestNy, depth: bestDepth });
        }
        return { contacts: contacts, corr: { nx: bestNx, ny: bestNy, depth: bestDepth } };
    }

    function nlCollideTris(A, B) {
        var ta = nlWorldTris(A), tb = nlWorldTris(B);
        if (!ta || !tb) return null;
        var contacts = [], i, j, m, t1, t2;
        for (i = 0; i < ta.length; i++) {
            t1 = ta[i];
            for (j = 0; j < tb.length; j++) {
                t2 = tb[j];
                if (t1.x1 < t2.x0 || t2.x1 < t1.x0 || t1.y1 < t2.y0 || t2.y1 < t1.y0) continue;
                m = nlSATTri(t1, t2);
                if (m) contacts.push({ x: m.x, y: m.y, nx: m.nx, ny: m.ny, depth: m.depth });
            }
        }
        if (!contacts.length) return null;
        contacts.sort(function (p, q) { return q.depth - p.depth; });
        var corr = contacts[0], keep = [], k, c2, dup;
        for (k = 0; k < contacts.length && keep.length < 8; k++) {
            c2 = contacts[k];
            if (c2.nx * corr.nx + c2.ny * corr.ny < 0.55) continue;
            dup = false;
            for (j = 0; j < keep.length; j++) {
                if (dist2(c2.x, c2.y, keep[j].x, keep[j].y) < 1.2 && (c2.nx * keep[j].nx + c2.ny * keep[j].ny) > 0.95) { dup = true; break; }
            }
            if (!dup) keep.push(c2);
        }
        return { contacts: keep, corr: corr };
    }

    function nlEdgeNormal(p1, p2) {
        var dx = p2[0] - p1[0], dy = p2[1] - p1[1], len = Math.sqrt(dx * dx + dy * dy);
        return len < 1e-9 ? [0, 0] : [dy / len, -dx / len];
    }

    function nlCollidePoly(A, B) {
        var ca = nlWorldContours(A), cb = nlWorldContours(B), aa = nlAABB(A), ab = nlAABB(B), contacts = [], i, j, k, l;
        function vertexContacts(from, toAABB, toContours, sign) {
            for (i = 0; i < from.length; i++) {
                var contour = from[i];
                for (j = 0; j < contour.length; j++) {
                    var p = contour[j];
                    if (p[0] < toAABB.x0 - 0.5 || p[0] > toAABB.x1 + 0.5 || p[1] < toAABB.y0 - 0.5 || p[1] > toAABB.y1 + 0.5) continue;
                    if (!nlPointInContours(p[0], p[1], toContours)) continue;
                    var e = nlNearestEdge(p[0], p[1], toContours);
                    if (e && e.depth > 0.01) contacts.push({ x: p[0], y: p[1], nx: e.nx * sign, ny: e.ny * sign, depth: e.depth });
                }
            }
        }
        vertexContacts(ca, ab, cb, -1);
        vertexContacts(cb, aa, ca, 1);
        if (contacts.length === 0) {
            var dx = B.x - A.x, dy = B.y - A.y;
            for (i = 0; i < ca.length && contacts.length < 4; i++) for (j = 0; j < ca[i].length && contacts.length < 4; j++) {
                var a1 = ca[i][j], a2 = ca[i][(j + 1) % ca[i].length];
                for (k = 0; k < cb.length && contacts.length < 4; k++) for (l = 0; l < cb[k].length && contacts.length < 4; l++) {
                    var b1 = cb[k][l], b2 = cb[k][(l + 1) % cb[k].length];
                    var hit = nlSegHit(a1[0], a1[1], a2[0], a2[1], b1[0], b1[1], b2[0], b2[1]);
                    if (!hit) continue;
                    var na = nlEdgeNormal(a1, a2), nb = nlEdgeNormal(b1, b2), nx, ny;
                    if (na[0] * dx + na[1] * dy >= 0) { nx = na[0]; ny = na[1]; } else { nx = -nb[0]; ny = -nb[1]; }
                    contacts.push({ x: hit[0], y: hit[1], nx: nx, ny: ny, depth: 0.6 });
                }
            }
        }
        if (!contacts.length) return null;
        var uniq = [], c, u, dup;
        for (i = 0; i < contacts.length; i++) {
            c = contacts[i]; dup = false;
            for (j = 0; j < uniq.length; j++) { u = uniq[j]; if (dist2(c.x, c.y, u.x, u.y) < 0.6 && (c.nx * u.nx + c.ny * u.ny) > 0.9) { dup = true; break; } }
            if (!dup) uniq.push(c);
        }
        if (uniq.length > 8) { uniq.sort(function (p, q) { return q.depth - p.depth; }); uniq.length = 8; }
        var corr = uniq[0];
        for (i = 1; i < uniq.length; i++) if (uniq[i].depth > corr.depth) corr = uniq[i];
        return { contacts: uniq, corr: corr };
    }

    function nlPairKey(a, b) { return a < b ? (a + ":" + b) : (b + ":" + a); }

    function nlGroupsCanCollide(A, B) {
        if (A.colGroup === 0 || B.colGroup === 0) return true;
        return A.colGroup === B.colGroup;
    }

    function nlBuildData(world) {
        var data = { walls: [], pairs: [], joints: [], sensorHits: [] }, i, j, k, b, A, B, corners, m, contacts;

        if (world.wallTop || world.wallBottom || world.wallLeft || world.wallRight) {
            for (i = 0; i < world.bodies.length; i++) {
                b = world.bodies[i];
                if (b.isStatic || b.isSensor || !b.awake) continue;
                corners = nlWorldPoints(b);
                for (k = 0; k < corners.length; k++) {
                    var x = corners[k][0], y = corners[k][1];
                    if (world.wallLeft && x < 0) data.walls.push({ b: b, x: 0, y: y, nx: 1, ny: 0, depth: -x });
                    else if (world.wallRight && x > world.width) data.walls.push({ b: b, x: world.width, y: y, nx: -1, ny: 0, depth: x - world.width });
                    if (world.wallTop && y < 0) data.walls.push({ b: b, x: x, y: 0, nx: 0, ny: 1, depth: -y });
                    else if (world.wallBottom && y > world.height) data.walls.push({ b: b, x: x, y: world.height, nx: 0, ny: -1, depth: y - world.height });
                }
            }
        }

        if (world.collisions) {
            var list = world.bodies;
            for (i = 0; i < list.length; i++) {
                A = list[i];
                for (j = i + 1; j < list.length; j++) {
                    B = list[j];
                    var eitherSensor = A.isSensor || B.isSensor;
                    if (!eitherSensor) {
                        if (A.isStatic && B.isStatic) continue;
                        if (!A.awake && !B.awake) continue;
                        if (!A.awake && B.isStatic && !B.isKinematic) continue;
                        if (!B.awake && A.isStatic && !A.isKinematic) continue;
                        if (!nlGroupsCanCollide(A, B)) continue;
                        if (world.noCollide[nlPairKey(A.id, B.id)]) continue;
                    }
                    var aa = nlAABB(A), ab = nlAABB(B);
                    if (aa.x1 < ab.x0 || ab.x1 < aa.x0 || aa.y1 < ab.y0 || ab.y1 < aa.y0) continue;
                    if (!A.poly && !B.poly) {
                        m = nlCollide(A, B);
                        if (!m) continue;
                        contacts = [];
                        for (k = 0; k < m.points.length; k++) contacts.push({ x: m.points[k][0], y: m.points[k][1], nx: m.nx, ny: m.ny, depth: m.depth });
                        if (!contacts.length) continue;
                        m = { contacts: contacts, corr: { nx: m.nx, ny: m.ny, depth: m.depth } };
                    } else if (A.convex && B.convex) {
                        m = nlSATConvex(A, B);
                        if (!m) continue;
                    } else {
                        m = nlCollideTris(A, B);
                        if (!m) continue;
                    }
                    if (eitherSensor) {
                        data.sensorHits.push({ A: A, B: B });
                        continue;
                    }
                    // Wake dormant body if struck by a moving body above threshold.
                    if (!A.awake && B.awake) {
                        var spdB = Math.sqrt(B.vx * B.vx + B.vy * B.vy) + Math.abs(B.w) * Math.max(B.hw, B.hh);
                        if (spdB >= A.wakeThreshold) A.awake = true;
                    }
                    if (!B.awake && A.awake) {
                        var spdA = Math.sqrt(A.vx * A.vx + A.vy * A.vy) + Math.abs(A.w) * Math.max(A.hw, A.hh);
                        if (spdA >= B.wakeThreshold) B.awake = true;
                    }
                    data.pairs.push({
                        A: A, B: B, contacts: m.contacts, corr: m.corr,
                        e: (A.restitution + B.restitution) / 2,
                        mu: Math.sqrt(Math.max(0, A.friction * B.friction))
                    });
                }
            }
        }

        for (i = 0; i < world.joints.length; i++) {
            var J = world.joints[i];
            A = J.A; B = J.B;
            if (!A || (A.isStatic && (!B || B.isStatic))) continue;
            var ax = A.x + nlRotX(J.la[0], J.la[1], A.a);
            var ay = A.y + nlRotY(J.la[0], J.la[1], A.a);
            var bx, by;
            if (B) { bx = B.x + nlRotX(J.lb[0], J.lb[1], B.a); by = B.y + nlRotY(J.lb[0], J.lb[1], B.a); }
            else { bx = J.worldB ? J.worldB[0] : ax; by = J.worldB ? J.worldB[1] : ay; }
            var dx = bx - ax, dy = by - ay, d = Math.sqrt(dx * dx + dy * dy), nx, ny;
            if (d > 1e-6) { nx = dx / d; ny = dy / d; }
            else {
                nx = B ? B.x - A.x : 1; ny = B ? B.y - A.y : 0;
                var dd = Math.sqrt(nx * nx + ny * ny);
                if (dd < 1e-6) { nx = 1; ny = 0; } else { nx /= dd; ny /= dd; }
            }
            var rAx = ax - A.x, rAy = ay - A.y, rBx = B ? bx - B.x : 0, rBy = B ? by - B.y : 0;
            var rnA = rAx * ny - rAy * nx, rnB = B ? rBx * ny - rBy * nx : 0;
            var invA = A.invMass, invB = B ? B.invMass : 0, iA = A.invI, iB = B ? B.invI : 0;
            // Piston world axis
            var pAng = A.a + (J.axisAngle || 0) * Math.PI / 180;
            var pax = Math.cos(pAng), pay = Math.sin(pAng);
            var pnx = -pay, pny = pax;
            var prnA = rAx * pny - rAy * pnx, prnB = B ? rBx * pny - rBy * pnx : 0;
            var praA = rAx * pay - rAy * pax, praB = B ? rBx * pay - rBy * pax : 0;
            data.joints.push({
                src: J, A: A, B: B, nx: nx, ny: ny, d: d, dx: dx, dy: dy,
                rAx: rAx, rAy: rAy, rBx: rBx, rBy: rBy,
                eff: invA + invB + rnA * rnA * iA + rnB * rnB * iB,
                invA: invA, invB: invB, iA: iA, iB: iB, rnA: rnA, rnB: rnB,
                pax: pax, pay: pay, pnx: pnx, pny: pny,
                pProj: dx * pax + dy * pay, pPerp: dx * pnx + dy * pny,
                pEffPerp: invA + invB + prnA * prnA * iA + prnB * prnB * iB,
                pEffAxis: invA + invB + praA * praA * iA + praB * praB * iB
            });
        }
        return data;
    }

    var REST_SPEED = 32, CONTACT_SLOP = 0.25;

    function nlPrepContacts(data) {
        var i, j, c, ct, p, A, B, rx, ry, rn, rt, vn, b;
        for (i = 0; i < data.walls.length; i++) {
            c = data.walls[i]; b = c.b;
            rx = c.x - b.x; ry = c.y - b.y;
            c.rx = rx; c.ry = ry; c.tx = -c.ny; c.ty = c.nx;
            rn = rx * c.ny - ry * c.nx; rt = rx * c.ty - ry * c.tx;
            c.effN = b.invMass + rn * rn * b.invI; c.effT = b.invMass + rt * rt * b.invI;
            vn = (b.vx - b.w * ry) * c.nx + (b.vy + b.w * rx) * c.ny;
            c.bias = vn < -REST_SPEED ? -b.restitution * vn : 0;
            c.accN = 0; c.accT = 0; c.mu = b.friction;
        }
        for (i = 0; i < data.pairs.length; i++) {
            p = data.pairs[i]; A = p.A; B = p.B;
            for (j = 0; j < p.contacts.length; j++) {
                ct = p.contacts[j];
                ct.rAx = ct.x - A.x; ct.rAy = ct.y - A.y;
                ct.rBx = ct.x - B.x; ct.rBy = ct.y - B.y;
                ct.tx = -ct.ny; ct.ty = ct.nx;
                var rnA = ct.rAx * ct.ny - ct.rAy * ct.nx, rnB = ct.rBx * ct.ny - ct.rBy * ct.nx;
                var rtA = ct.rAx * ct.ty - ct.rAy * ct.tx, rtB = ct.rBx * ct.ty - ct.rBy * ct.tx;
                ct.effN = A.invMass + B.invMass + rnA * rnA * A.invI + rnB * rnB * B.invI;
                ct.effT = A.invMass + B.invMass + rtA * rtA * A.invI + rtB * rtB * B.invI;
                var vAx = A.vx - A.w * ct.rAy, vAy = A.vy + A.w * ct.rAx;
                var vBx = B.vx - B.w * ct.rBy, vBy = B.vy + B.w * ct.rBx;
                vn = (vBx - vAx) * ct.nx + (vBy - vAy) * ct.ny;
                ct.bias = vn < -REST_SPEED ? -p.e * vn : 0;
                ct.accN = 0; ct.accT = 0;
            }
        }
    }

    function nlApplyPair(p, ct, d) {
        var A = p.A, B = p.B;
        A.vx -= d * ct.nx * A.invMass; A.vy -= d * ct.ny * A.invMass;
        A.w -= (ct.rAx * (d * ct.ny) - ct.rAy * (d * ct.nx)) * A.invI;
        B.vx += d * ct.nx * B.invMass; B.vy += d * ct.ny * B.invMass;
        B.w += (ct.rBx * (d * ct.ny) - ct.rBy * (d * ct.nx)) * B.invI;
    }

    function nlApplyPairTangent(p, ct, d) {
        var A = p.A, B = p.B;
        A.vx -= d * ct.tx * A.invMass; A.vy -= d * ct.ty * A.invMass;
        A.w -= (ct.rAx * (d * ct.ty) - ct.rAy * (d * ct.tx)) * A.invI;
        B.vx += d * ct.tx * B.invMass; B.vy += d * ct.ty * B.invMass;
        B.w += (ct.rBx * (d * ct.ty) - ct.rBy * (d * ct.tx)) * B.invI;
    }

    function nlApplySprings(data, h) {
        for (var i = 0; i < data.joints.length; i++) {
            var J = data.joints[i], A = J.A, B = J.B, type = J.src.type;
            if ((type !== "spring" && type !== "blob") || J.eff < 1e-9) continue;
            var vAx = A.vx - A.w * J.rAy, vAy = A.vy + A.w * J.rAx;
            var vBx = B ? B.vx - B.w * J.rBy : 0, vBy = B ? B.vy + B.w * J.rBx : 0;
            var vrel = (vBx - vAx) * J.nx + (vBy - vAy) * J.ny;
            var k = J.src.stiffness * (type === "blob" ? 0.65 : 1);
            var c = 2 * J.src.damping * Math.sqrt(k);
            var dv = -h * (k * (J.d - J.src.rest) + (c + k * h) * vrel) / (1 + c * h + k * h * h);
            var imp = dv / J.eff;
            A.vx -= imp * J.nx * J.invA; A.vy -= imp * J.ny * J.invA;
            A.w -= (J.rAx * (imp * J.ny) - J.rAy * (imp * J.nx)) * J.iA;
            if (B) {
                B.vx += imp * J.nx * J.invB; B.vy += imp * J.ny * J.invB;
                B.w += (J.rBx * (imp * J.ny) - J.rBy * (imp * J.nx)) * J.iB;
            }
            if (type === "blob" && (J.iA + J.iB) > 1e-9) {
                // Soft angular restoration for blob volume/shape preservation
                var err = angleDiff(A.a - (B ? B.a : 0), J.src.relAngle);
                var relW = A.w - (B ? B.w : 0);
                var aw = (-err * 12 - relW * 1.5) * h / (J.iA + J.iB) * 0.05;
                A.w += aw * J.iA;
                if (B) B.w -= aw * J.iB;
            }
        }
    }

    function nlSolveVelocities(data, h) {
        var i, j, J, A, B, vAx, vAy, vBx, vBy, rvx, rvy, vrel, target, imp;
        for (i = 0; i < data.joints.length; i++) {
            J = data.joints[i]; A = J.A; B = J.B;
            var type = J.src.type;
            if (type === "spring" || type === "blob") continue;
            vAx = A.vx - A.w * J.rAy; vAy = A.vy + A.w * J.rAx;
            vBx = B ? B.vx - B.w * J.rBy : 0; vBy = B ? B.vy + B.w * J.rBx : 0;
            rvx = vBx - vAx; rvy = vBy - vAy;

            if (type === "piston") {
                // 1. Lock perpendicular motion
                if (J.pEffPerp > 1e-9) {
                    var vPerp = rvx * J.pnx + rvy * J.pny;
                    var impP = clamp((-J.pPerp / h * 0.4 - vPerp) / J.pEffPerp, -20000, 20000);
                    A.vx -= impP * J.pnx * J.invA; A.vy -= impP * J.pny * J.invA;
                    A.w -= (J.rAx * (impP * J.pny) - J.rAy * (impP * J.pnx)) * J.iA;
                    if (B) { B.vx += impP * J.pnx * J.invB; B.vy += impP * J.pny * J.invB; B.w += (J.rBx * (impP * J.pny) - J.rBy * (impP * J.pnx)) * J.iB; }
                }
                // 2. Motor & Limits along piston axis (A's position & velocity relative to B)
                if (J.pEffAxis > 1e-9) {
                    var vRelA = -(rvx * J.pax + rvy * J.pay);
                    var pPosA = -J.pProj;
                    var minL = J.src.minLimit, maxL = J.src.maxLimit;
                    var impOnA = 0;
                    if (minL < maxL && pPosA <= minL && (vRelA < 0 || J.src.motor < 0)) {
                        impOnA = clamp(((minL - pPosA) / h * 0.35 - vRelA) / J.pEffAxis, 0, 20000);
                    } else if (minL < maxL && pPosA >= maxL && (vRelA > 0 || J.src.motor > 0)) {
                        impOnA = clamp(((maxL - pPosA) / h * 0.35 - vRelA) / J.pEffAxis, -20000, 0);
                    } else if (Math.abs(J.src.motor) > 1e-6) {
                        impOnA = clamp((J.src.motor - vRelA) * 0.35 / J.pEffAxis, -20000, 20000);
                    }
                    if (impOnA !== 0) {
                        A.vx += impOnA * J.pax * J.invA; A.vy += impOnA * J.pay * J.invA;
                        A.w += (J.rAx * (impOnA * J.pay) - J.rAy * (impOnA * J.pax)) * J.iA;
                        if (B) { B.vx -= impOnA * J.pax * J.invB; B.vy -= impOnA * J.pay * J.invB; B.w -= (J.rBx * (impOnA * J.pay) - J.rBy * (impOnA * J.pax)) * J.iB; }
                    }
                }
                // 3. Lock relative rotation
                var pAngEff = J.iA + J.iB;
                if (pAngEff > 1e-9) {
                    var pErr = angleDiff(A.a - (B ? B.a : 0), J.src.relAngle);
                    var pAw = (-pErr / h * 0.3 - (A.w - (B ? B.w : 0))) / pAngEff;
                    A.w += pAw * J.iA; if (B) B.w -= pAw * J.iB;
                }
                continue;
            }

            if (J.eff < 1e-9) continue;
            vrel = rvx * J.nx + rvy * J.ny;
            var C = J.d - J.src.rest;
            target = -C / h * (type === "distance" ? 0.22 : 0.45);
            imp = clamp((target - vrel) / J.eff, -20000, 20000);
            A.vx -= imp * J.nx * J.invA; A.vy -= imp * J.ny * J.invA;
            A.w -= (J.rAx * (imp * J.ny) - J.rAy * (imp * J.nx)) * J.iA;
            if (B) {
                B.vx += imp * J.nx * J.invB; B.vy += imp * J.ny * J.invB;
                B.w += (J.rBx * (imp * J.ny) - J.rBy * (imp * J.nx)) * J.iB;
            }
            if (type === "weld") {
                var err = angleDiff(A.a - (B ? B.a : 0), J.src.relAngle), angEff = J.iA + J.iB;
                if (angEff > 1e-9) {
                    var aw = (-err / h * 0.3 - (A.w - (B ? B.w : 0))) / angEff;
                    A.w += aw * J.iA; if (B) B.w -= aw * J.iB;
                }
            } else if (type === "wheel") {
                var ae = J.iA + J.iB;
                if (ae > 1e-9) {
                    var mw = (J.src.motor - (A.w - (B ? B.w : 0))) * 0.25 / ae;
                    A.w += mw * J.iA; if (B) B.w -= mw * J.iB;
                }
            }
        }

        for (i = 0; i < data.walls.length; i++) {
            var c = data.walls[i], body = c.b;
            if (c.effN < 1e-9) continue;
            var vn = (body.vx - body.w * c.ry) * c.nx + (body.vy + body.w * c.rx) * c.ny;
            var newAcc = Math.max(0, c.accN + (c.bias - vn) / c.effN), d = newAcc - c.accN;
            c.accN = newAcc;
            if (d !== 0) {
                body.vx += d * c.nx * body.invMass; body.vy += d * c.ny * body.invMass;
                body.w += (c.rx * (d * c.ny) - c.ry * (d * c.nx)) * body.invI;
            }
            if (c.effT > 1e-9) {
                var vt = (body.vx - body.w * c.ry) * c.tx + (body.vy + body.w * c.rx) * c.ty;
                var maxF = c.mu * c.accN, newT = clamp(c.accT - vt / c.effT, -maxF, maxF), dt = newT - c.accT;
                c.accT = newT;
                if (dt !== 0) {
                    body.vx += dt * c.tx * body.invMass; body.vy += dt * c.ty * body.invMass;
                    body.w += (c.rx * (dt * c.ty) - c.ry * (dt * c.tx)) * body.invI;
                }
            }
            if (c.ny < -0.7) body.grounded = true;
        }

        for (i = 0; i < data.pairs.length; i++) {
            var p = data.pairs[i];
            p.A.inContact = true; p.B.inContact = true;
            for (j = 0; j < p.contacts.length; j++) {
                var ct = p.contacts[j];
                if (Math.abs(ct.ny) > 0.7) { p.A.grounded = true; p.B.grounded = true; }
                if (ct.effN < 1e-9) continue;
                var avx = p.A.vx - p.A.w * ct.rAy, avy = p.A.vy + p.A.w * ct.rAx;
                var bvx = p.B.vx - p.B.w * ct.rBy, bvy = p.B.vy + p.B.w * ct.rBx;
                vn = (bvx - avx) * ct.nx + (bvy - avy) * ct.ny;
                var na = Math.max(0, ct.accN + (ct.bias - vn) / ct.effN), dn = na - ct.accN;
                ct.accN = na;
                if (dn !== 0) nlApplyPair(p, ct, dn);
                if (ct.effT > 1e-9) {
                    avx = p.A.vx - p.A.w * ct.rAy; avy = p.A.vy + p.A.w * ct.rAx;
                    bvx = p.B.vx - p.B.w * ct.rBy; bvy = p.B.vy + p.B.w * ct.rBx;
                    vt = (bvx - avx) * ct.tx + (bvy - avy) * ct.ty;
                    var mf = p.mu * ct.accN, nt = clamp(ct.accT - vt / ct.effT, -mf, mf), dt2 = nt - ct.accT;
                    ct.accT = nt;
                    if (dt2 !== 0) nlApplyPairTangent(p, ct, dt2);
                }
            }
        }
    }

    function nlCorrect(world, data) {
        var i, j, c, m, b, ct, passes = 3, pass, walls = [];
        for (i = 0; i < data.walls.length; i++) {
            c = data.walls[i];
            var found = null;
            for (j = 0; j < walls.length; j++) if (walls[j].b === c.b && walls[j].nx === c.nx && walls[j].ny === c.ny) { found = walls[j]; break; }
            if (!found) walls.push({ b: c.b, nx: c.nx, ny: c.ny, depth: c.depth });
            else if (c.depth > found.depth) found.depth = c.depth;
        }
        for (i = 0; i < data.pairs.length; i++) for (j = 0; j < data.pairs[i].contacts.length; j++) data.pairs[i].contacts[j].left = data.pairs[i].contacts[j].depth;

        for (pass = 0; pass < passes; pass++) {
            for (i = 0; i < walls.length; i++) {
                c = walls[i]; b = c.b;
                if (!(c.depth > CONTACT_SLOP)) continue;
                var corr = Math.min(c.depth - CONTACT_SLOP, 12) * 0.4;
                b.x += c.nx * corr; b.y += c.ny * corr; c.depth -= corr;
            }
            for (i = 0; i < data.pairs.length; i++) {
                m = data.pairs[i];
                var sum = m.A.invMass + m.B.invMass;
                if (sum < 1e-9) continue;
                var list = m.contacts, share = 1 / Math.max(1, list.length), mx = 0, my = 0;
                for (j = 0; j < list.length; j++) {
                    ct = list[j];
                    if (!(ct.left > CONTACT_SLOP)) continue;
                    var pc = Math.min(ct.left - CONTACT_SLOP, 12) * 0.4 * share / sum;
                    m.A.x -= ct.nx * pc * m.A.invMass; m.A.y -= ct.ny * pc * m.A.invMass;
                    m.B.x += ct.nx * pc * m.B.invMass; m.B.y += ct.ny * pc * m.B.invMass;
                    mx += ct.nx * pc * sum; my += ct.ny * pc * sum;
                }
                for (j = 0; j < list.length; j++) list[j].left -= mx * list[j].nx + my * list[j].ny;
            }
            for (i = 0; i < data.joints.length; i++) {
                var J = data.joints[i], src = J.src, invA = J.A.invMass, invB = J.B ? J.B.invMass : 0, sum2 = invA + invB;
                if (src.type === "piston") {
                    if (sum2 > 1e-9 && Math.abs(J.pPerp) > CONTACT_SLOP) {
                        var cp = (J.pPerp - (J.pPerp > 0 ? CONTACT_SLOP : -CONTACT_SLOP)) * 0.5 / sum2;
                        J.A.x += J.pnx * cp * invA; J.A.y += J.pny * cp * invA;
                        if (J.B) { J.B.x -= J.pnx * cp * invB; J.B.y -= J.pny * cp * invB; }
                    }
                    continue;
                }
                var C = J.d - src.rest, beta = (src.type === "spring" || src.type === "blob") ? 0 : 0.5;
                if (sum2 > 1e-9 && Math.abs(C) > CONTACT_SLOP) {
                    var corr2 = (C - (C > 0 ? CONTACT_SLOP : -CONTACT_SLOP)) * beta / sum2;
                    J.A.x += J.nx * corr2 * invA; J.A.y += J.ny * corr2 * invA;
                    if (J.B) { J.B.x -= J.nx * corr2 * invB; J.B.y -= J.ny * corr2 * invB; }
                }
                if (src.type === "weld") {
                    var err = angleDiff(J.A.a - (J.B ? J.B.a : 0), src.relAngle), ai = J.iA + J.iB;
                    if (ai > 1e-9 && Math.abs(err) > 0.001) { J.A.a -= err * J.iA / ai; if (J.B) J.B.a += err * J.iB / ai; }
                }
            }
        }
    }

    function nlDamp(world, h) {
        for (var i = 0; i < world.bodies.length; i++) {
            var b = world.bodies[i];
            if (b.isStatic || b.isSensor || !b.awake) continue;
            b.w *= 1 / (1 + 0.6 * h);
            var spd = Math.sqrt(b.vx * b.vx + b.vy * b.vy);
            if (!b.isAematic && (b.grounded || b.inContact)) {
                if (spd < 12 && Math.abs(b.w) < 0.15) {
                    b.vx *= 0.6; b.vy *= 0.6; b.w *= 0.5;
                    spd = Math.sqrt(b.vx * b.vx + b.vy * b.vy);
                }
                if (spd < 2.5 && Math.abs(b.w) < 0.04) { b.vx = 0; b.vy = 0; b.w = 0; continue; }
            }
            var rest = Math.min(0.35, 0.5 * (b.gEff || 0) * h);
            if (!b.isAematic && spd < rest && Math.abs(b.w) < 0.01) { b.vx = 0; b.vy = 0; b.w = 0; }
        }
    }

    function nlDetonateGrenade(world, gx, gy, radius, strength, upBias) {
        for (var i = 0; i < world.bodies.length; i++) {
            var b = world.bodies[i];
            if (b.isStatic || b.isSensor) continue;
            var dx = b.x - gx, dy = b.y - gy;
            var d = Math.sqrt(dx * dx + dy * dy);
            if (d > radius) continue;
            b.awake = true;
            var falloff = 1 - d / Math.max(1, radius);
            var nx = d > 1e-4 ? dx / d : 0;
            var ny = d > 1e-4 ? dy / d : -1;
            var imp = strength * falloff;
            b.vx += nx * imp;
            b.vy += ny * imp - (upBias / 100) * imp;
            b.w += ((dx > 0 ? 1 : -1) * falloff * 4);
        }
    }

    function nlProcessSpecials(world, data, bodyById) {
        var i, j, b;
        // 1. Grenades
        for (i = 0; i < world.grenades.length; i++) {
            var g = world.grenades[i];
            if (g.fired || world.simTime < g.time) continue;
            g.fired = true;
            var gx = g.x, gy = g.y;
            if (g.layer && bodyById[g.layer.id]) { gx = bodyById[g.layer.id].x; gy = bodyById[g.layer.id].y; }
            else if (g.layer) { var gp = readBodyPose(g.layer, world.compStart + world.simTime); if (gp) { gx = gp.x; gy = gp.y; } }
            nlDetonateGrenade(world, gx, gy, g.radius, g.strength, g.upBias);
        }
        // 2. Teleportation Portals
        for (i = 0; i < world.portals.length; i++) {
            var p = world.portals[i];
            var ix = p.inX, iy = p.inY, ox = p.outX, oy = p.outY;
            if (p.inLayer && bodyById[p.inLayer.id]) { ix = bodyById[p.inLayer.id].x; iy = bodyById[p.inLayer.id].y; }
            if (p.outLayer && bodyById[p.outLayer.id]) { ox = bodyById[p.outLayer.id].x; oy = bodyById[p.outLayer.id].y; }
            for (j = 0; j < world.bodies.length; j++) {
                b = world.bodies[j];
                if (b.isStatic || b.isSensor || !b.awake || b.portalCooldown > 0) continue;
                if (p.inLayer && b.id === p.inLayer.id) continue;
                if (p.outLayer && b.id === p.outLayer.id) continue;
                if (dist2(b.x, b.y, ix, iy) <= p.radius) {
                    b.x = ox; b.y = oy;
                    b.vx *= p.velScale; b.vy *= p.velScale;
                    b.portalCooldown = p.cooldown;
                }
            }
        }
        // 3. Triggermatic
        for (i = 0; i < world.triggers.length; i++) {
            var tr = world.triggers[i];
            var hitBody = null, fired = false;
            if (tr.cond === "atTime") {
                if (!tr.fired && world.simTime >= tr.time) { fired = true; tr.fired = true; }
            } else if (tr.cond === "onEnterSensor" && data) {
                for (j = 0; j < data.sensorHits.length; j++) {
                    var sh = data.sensorHits[j];
                    if (!tr.sourceId || sh.A.id === tr.sourceId || sh.B.id === tr.sourceId) {
                        hitBody = (sh.A.id === tr.sourceId) ? sh.B : sh.A;
                        fired = true; break;
                    }
                }
            } else if (tr.cond === "onCollision" && data) {
                for (j = 0; j < data.pairs.length; j++) {
                    var pr = data.pairs[j];
                    if (!tr.sourceId || pr.A.id === tr.sourceId || pr.B.id === tr.sourceId) {
                        hitBody = (pr.A.id === tr.sourceId) ? pr.B : pr.A;
                        fired = true; break;
                    }
                }
            } else if (tr.cond === "onSpeedAbove") {
                for (j = 0; j < world.bodies.length; j++) {
                    b = world.bodies[j];
                    if (b.isStatic || b.isSensor) continue;
                    if (tr.sourceId && b.id !== tr.sourceId) continue;
                    if (Math.sqrt(b.vx * b.vx + b.vy * b.vy) >= tr.threshold) { hitBody = b; fired = true; break; }
                }
            }
            if (!fired) continue;
            var target = tr.targetId ? bodyById[tr.targetId] : hitBody;
            if (tr.action === "wake") {
                if (target) target.awake = true;
                else for (j = 0; j < world.bodies.length; j++) world.bodies[j].awake = true;
            } else if (tr.action === "impulse") {
                if (target && !target.isStatic) { target.awake = true; target.vx += tr.ix; target.vy += tr.iy; }
                else for (j = 0; j < world.bodies.length; j++) {
                    if (!world.bodies[j].isStatic && !world.bodies[j].isSensor) {
                        world.bodies[j].awake = true; world.bodies[j].vx += tr.ix; world.bodies[j].vy += tr.iy;
                    }
                }
            } else if (tr.action === "grenade") {
                var bx = target ? target.x : world.width / 2, by = target ? target.y : world.height / 2;
                nlDetonateGrenade(world, bx, by, st.grenadeRadius, st.grenadeStrength, st.grenadeUpBias);
            } else if (tr.action === "setDynamic") {
                if (target) nlSetBodyDynamic(target);
            } else if (tr.action === "flipGravity" && !tr.flipped) {
                tr.flipped = true;
                world.gravityY = -world.gravityY;
            }
        }
    }

    var MAX_STEP_PX = 3;

    function nlStep(world, dt, bodyById) {
        var scaledDt = dt * (world.timeScale || 1);
        var base = Math.max(1, world.substeps || 6), h0 = scaledDt / base, worst = 0, i, b;
        for (i = 0; i < world.bodies.length; i++) {
            b = world.bodies[i];
            if (b.isStatic || b.isSensor || !b.awake) continue;
            var d = (Math.sqrt(b.vx * b.vx + b.vy * b.vy) + Math.abs(b.w) * Math.max(b.hw, b.hh)) * h0;
            if (d > worst) worst = d;
        }
        var extra = worst > MAX_STEP_PX ? Math.min(8, Math.ceil(worst / MAX_STEP_PX)) : 1;
        var sub = base * extra, h = scaledDt / sub, rounds = world.rounds || 2;
        var lastData = null;
        for (var s = 0; s < sub; s++) {
            nlIntegrate(world, h);
            for (var r = 0; r < rounds; r++) {
                var data = nlBuildData(world);
                lastData = data;
                if (!data.walls.length && !data.pairs.length && !data.joints.length) break;
                nlPrepContacts(data);
                if (r === 0) nlApplySprings(data, h);
                for (var it = 0; it < (world.iterations || 8); it++) nlSolveVelocities(data, h);
                nlCorrect(world, data);
            }
            nlDamp(world, h);
        }
        world.simTime += scaledDt;
        nlProcessSpecials(world, lastData, bodyById || {});
    }
    // ==END ENGINE==

    // ------------------------------------------------------------------ bake planning
    //
    // The simulation is unchanged; these helpers decide which simulated frames
    // deserve a key. Both reduction modes are checked against every sample, so
    // the error left in the written curve is bounded by the Tolerance value.

    // AE temporal ease is a cubic Bezier in (time, value). Placing its x handles
    // at 1/3 and 2/3 of the segment makes the time parameterisation the
    // identity, so the value curve is the plain cubic Hermite below. A segment
    // is then described by two tangents, in value units per segment.
    var FIT_INFLUENCE = 100 / 3;

    function hermite(y0, y1, m0, m1, s) {
        var s2 = s * s, s3 = s2 * s;
        return (2 * s3 - 3 * s2 + 1) * y0 + (s3 - 2 * s2 + s) * m0 +
               (-2 * s3 + 3 * s2) * y1 + (s3 - s2) * m1;
    }

    // Least-squares Hermite tangents for one channel over samples a..b.
    function solveTangents(series, d, a, b, out) {
        var y0 = series[d][a], y1 = series[d][b], n = b - a;
        var s1010 = 0, s1111 = 0, s1011 = 0, r10 = 0, r11 = 0, i, s, s2, s3, h00, h10, h01, h11, c;
        for (i = a + 1; i < b; i++) {
            s = (i - a) / n; s2 = s * s; s3 = s2 * s;
            h00 = 2 * s3 - 3 * s2 + 1; h10 = s3 - 2 * s2 + s;
            h01 = -2 * s3 + 3 * s2;    h11 = s3 - s2;
            c = h00 * y0 + h01 * y1 - series[d][i];
            s1010 += h10 * h10; s1111 += h11 * h11; s1011 += h10 * h11;
            r10 -= h10 * c; r11 -= h11 * c;
        }
        var det = s1010 * s1111 - s1011 * s1011;
        if (!isFinite(det) || Math.abs(det) < 1e-12) { out[0] = 0; out[1] = 0; return; }
        out[0] = (r10 * s1111 - r11 * s1011) / det;
        out[1] = (r11 * s1010 - r10 * s1011) / det;
        if (!isFinite(out[0])) out[0] = 0;
        if (!isFinite(out[1])) out[1] = 0;
    }

    // A tangen is written as a percentage of the segment's value change, so a
    // run that starts and ends on the same value (a bounce arc returning to the
    // same height) has no scale to express it in: the speed would be infinite
    // and the host would draw a flat hold instead. Those runs are not
    // representable and get split at their peak instead.
    function tangentFits(m, span, dur) {
        if (!isFinite(m)) return false;
        if (Math.abs(m) < 1e-9) return true;
        if (Math.abs(span) < 1e-6) return false;
        return dur > 0 && Math.abs(100 * m / (dur * span)) <= 1e5;
    }

    // Worst sample error of a fitted run, measured as the distance across the
    // channels: px for a Position pair, deg for Rotation.
    function fitRun(series, a, b, m0s, m1s) {
        var nd = series.length, n = b - a, d, i, worst = 0, worstAt = -1, tmp = [0, 0];
        var dur = n;
        for (d = 0; d < nd; d++) {
            solveTangents(series, d, a, b, tmp);
            m0s[d] = tmp[0]; m1s[d] = tmp[1];
            if (!tangentFits(tmp[0], series[d][b] - series[d][a], dur) ||
                !tangentFits(tmp[1], series[d][b] - series[d][a], dur)) {
                // Not writable as an ease. Report the chord's worst sample so the
                // split lands on the peak of the arc rather than an arbitrary half.
                var lr = linearRunError(series, a, b);
                return { err: 1e9, at: lr.at };
            }
        }
        for (i = a + 1; i < b; i++) {
            var s = (i - a) / n, acc = 0;
            for (d = 0; d < nd; d++) {
                var e = hermite(series[d][a], series[d][b], m0s[d], m1s[d], s) - series[d][i];
                acc += e * e;
            }
            acc = Math.sqrt(acc);
            if (acc > worst) { worst = acc; worstAt = i; }
        }
        return { err: worst, at: worstAt };
    }

    function linearRunError(series, a, b) {
        var nd = series.length, n = b - a, d, i, worst = 0, worstAt = -1;
        for (i = a + 1; i < b; i++) {
            var s = (i - a) / n, acc = 0;
            for (d = 0; d < nd; d++) {
                var e = series[d][a] + (series[d][b] - series[d][a]) * s - series[d][i];
                acc += e * e;
            }
            acc = Math.sqrt(acc);
            if (acc > worst) { worst = acc; worstAt = i; }
        }
        return { err: worst, at: worstAt };
    }

    // Chops the series at the sample that misses worst, so a bounce stays a
    // corner instead of being smoothed into an arc that sinks through the floor.
    // A two-frame run is split too: a straight line through two frames of free
    // fall is already ~0.5px off at 30fps, so the tolerance has to win over the
    // segment length here.
    function splitRun(series, a, b, tol, fit, depth, segs) {
        var n = b - a;
        if (n <= 0) return;
        if (n === 1) { segs.push({ a: a, b: b, m0: null, m1: null, at: -1 }); return; }
        var res, m0s = null, m1s = null;
        if (fit) {
            m0s = []; m1s = [];
            res = fitRun(series, a, b, m0s, m1s);
        } else {
            res = linearRunError(series, a, b);
        }
        if (res.err <= tol + 1e-9 || depth >= 24) {
            segs.push({ a: a, b: b, m0: m0s, m1: m1s, at: res.at });
            return;
        }
        var mid = res.at;
        if (!(mid > a && mid < b)) mid = a + ((b - a) >> 1);
        if (!(mid > a && mid < b)) { segs.push({ a: a, b: b, m0: null, m1: null, at: -1 }); return; }
        splitRun(series, a, mid, tol, fit, depth + 1, segs);
        splitRun(series, mid, b, tol, fit, depth + 1, segs);
    }

    // A plan is the kept sample indices plus, per segment, the tangents that
    // reproduce the simulated curve when the segment is written with easies.
    function planKeys(series, mode, tol) {
        var n = series[0].length, plan = { idx: [], segs: [], fit: false }, i;
        if (mode === KEY_MODE_EXACT || !(tol > 0) || n < 3) {
            for (i = 0; i < n; i++) plan.idx.push(i);
            return plan;
        }
        var segs = [];
        splitRun(series, 0, n - 1, tol, mode === KEY_MODE_FIT, 0, segs);
        var seen = {}, rank = {};
        for (i = 0; i < segs.length; i++) {
            if (!seen[segs[i].a]) { seen[segs[i].a] = true; plan.idx.push(segs[i].a); }
            if (!seen[segs[i].b]) { seen[segs[i].b] = true; plan.idx.push(segs[i].b); }
        }
        plan.idx.sort(function (x, y) { return x - y; });
        for (i = 0; i < plan.idx.length; i++) rank[plan.idx[i]] = i;
        plan.fit = mode === KEY_MODE_FIT;
        for (i = 0; i < segs.length; i++) {
            plan.segs.push({ a: rank[segs[i].a], b: rank[segs[i].b], m0: segs[i].m0, m1: segs[i].m1, at: segs[i].at });
        }
        return plan;
    }

    // Converts a Hermite tangent (value units per segment) into a KeyframeEase
    // speed. Hosts disagree on the unit: some take a percentage of the
    // segment's value change per second, some take raw value units per second.
    // The written result is verified either way, so both are tried in turn.
    function easeFromSpeeds(list, dims, dv, dur, absolute) {
        var out = [], d, v, span;
        for (d = 0; d < dims; d++) {
            v = list && list.length > d ? list[d] : 0;
            span = dv && dv.length > d ? dv[d] : 0;
            if (!isFinite(v)) v = 0;
            if (!(dur > 0)) v = 0;
            else if (absolute) v = v / dur;
            else if (Math.abs(span) < 1e-6) v = 0;
            else v = 100 * v / (dur * span);
            if (!isFinite(v)) v = 0;
            out.push(new KeyframeEase(v, FIT_INFLUENCE));
        }
        return out;
    }

    // Eases for every kept key, indexed by plan position. A run without solved
    // tangents is a straight line, and its handles must follow the chord: a flat
    // handle holds the value and then snaps, which is a visible step.
    function buildRunEases(plan, series, times, dims, absolute) {
        var inSp = [], outSp = [], i, d;
        for (i = 0; i < plan.idx.length; i++) { inSp.push(null); outSp.push(null); }
        for (i = 0; i < plan.segs.length; i++) {
            var sg = plan.segs[i];
            if (sg.a === sg.b) continue;
            var ia = plan.idx[sg.a], ib = plan.idx[sg.b];
            var dur = times[ib] - times[ia];
            if (!(dur > 0)) continue;
            var dv = [];
            for (d = 0; d < dims; d++) dv.push(series[d][ib] - series[d][ia]);
            outSp[sg.a] = easeFromSpeeds(sg.m0 || dv, dims, dv, dur, absolute);
            inSp[sg.b] = easeFromSpeeds(sg.m1 || dv, dims, dv, dur, absolute);
        }
        return { ins: inSp, outs: outSp };
    }

    function markLinear(prop, idxList) {
        var i;
        for (i = 0; i < idxList.length; i++) {
            try { prop.setInterpolationTypeAtKey(idxList[i], KeyframeInterpolationType.LINEAR, KeyframeInterpolationType.LINEAR); } catch (e) {}
        }
    }

    // A fitted key needs Bezier temporal interpolation or the host is free to
    // ignore the handles and draw a straight line.
    function markBezier(prop, i) {
        try {
            prop.setInterpolationTypeAtKey(i, KeyframeInterpolationType.BEZIER, KeyframeInterpolationType.BEZIER);
        } catch (e) {
            try { prop.setInterpolationTypeAtKey(i, 2, 2); } catch (e2) {}
        }
    }

    // The host keeps keys sorted by time, so a key written inside the baked
    // range lands wherever its time puts it, not at the end of the channel. A
    // layer that already has keys after the range - or a bake that starts
    // mid-timeline - makes `numKeys + 1` point at somebody else's key, which
    // is how keys end up with the wrong interpolation and ease. Match the
    // times actually written instead and work from those indices.
    function indexWrittenKeys(prop, putTimes) {
        var out = [], n = 0, i, k, at;
        try { n = prop.numKeys; } catch (e) { return out; }
        k = 1;
        for (i = 0; i < putTimes.length; i++) {
            at = putTimes[i];
            while (k <= n) {
                var kt = null;
                try { kt = prop.keyTime(k); } catch (e2) { kt = null; }
                if (kt === null) return out;
                if (kt >= at - 1e-6) {
                    if (kt <= at + 1e-6) { out.push(k); k++; }
                    break;
                }
                k++;
            }
        }
        return out;
    }

    function valueOf(prop, t) { try { return prop.valueAtTime(t, false); } catch (e) { return null; } }

    // What the host turned out to do, learned from the first channels of a bake.
    // A bake touches dozens of channels that all run on the same host, so paying
    // the read-back cost on every one of them is wasted work. The first two
    // channels are always checked - that covers Position and Rotation, which can
    // behave differently - and after that only every eighth channel is, so a
    // host that changes behaviour mid-bake is still caught without paying for a
    // read-back 40 times.
    var fitLearn = { unit: -1, handlesOff: false, linearOff: false, seen: 0 };
    var VERIFY_PROBES = 96;

    function resetFitLearn() { fitLearn.unit = -1; fitLearn.handlesOff = false; fitLearn.linearOff = false; fitLearn.seen = 0; }

    function shouldVerify() { return fitLearn.seen <= 2 || (fitLearn.seen % 8) === 0; }

    // Reads the written channel back and compares the sampled frames against
    // what the host actually evaluates. This is the only check that covers what
    // the host really does with the keys, so an unreadable property counts as a
    // failure instead of a pass: a fit that cannot be confirmed is not worth
    // keeping. Each segment is probed at its worst sample - the place a wrong
    // curve shows first - and the rest of the budget is spread across the run.
    function verifyWritten(prop, plan, series, times, dims, tol) {
        var limit = tol + 1e-4, i, k;
        var gaps = 0;
        for (i = 1; i < plan.idx.length; i++) gaps += Math.max(0, plan.idx[i] - plan.idx[i - 1] - 1);
        if (!gaps) return true;
        var stride = Math.max(1, Math.ceil(gaps / VERIFY_PROBES));
        var at = {}, s;
        for (s = 0; s < plan.segs.length; s++) at[plan.segs[s].a] = plan.segs[s].at;
        for (i = 1; i < plan.idx.length; i++) {
            var a = plan.idx[i - 1], b = plan.idx[i];
            if (b - a < 2) continue;
            var worst = at[i - 1];
            if (worst > a && worst < b && !withinTolerance(prop, series, times, dims, worst, limit)) return false;
            for (k = a + 1 + ((i - 1) % stride); k < b; k += stride) {
                if (!withinTolerance(prop, series, times, dims, k, limit)) return false;
            }
            if (stride > 1) {
                var mid = a + ((b - a) >> 1);
                if (!withinTolerance(prop, series, times, dims, mid, limit)) return false;
            }
        }
        return true;
    }

    function withinTolerance(prop, series, times, dims, k, limit) {
        var v = valueOf(prop, times[k]), nd = series.length, acc = 0, d;
        if (v === null || v === undefined) return false;
        for (d = 0; d < nd; d++) {
            var got = Number(nd === 1 ? v : v[d]);
            if (!isFinite(got)) return false;
            var e = got - series[d][k];
            acc += e * e;
        }
        return Math.sqrt(acc) <= limit;
    }

    // Writes the kept samples, then the handles. Returns the key count.
    function writePlan(prop, plan, series, times, fd, dims, tol) {
        if (!prop || !plan.idx.length) return 0;
        var i, d, si, val;
        var putTimes = [], putVals = [];
        for (i = 0; i < plan.idx.length; i++) {
            si = plan.idx[i];
            if (series.length === 1) val = series[0][si];
            else { val = []; for (d = 0; d < series.length; d++) val.push(series[d][si]); }
            putTimes.push(times[si]); putVals.push(val);
        }
        var batched = false;
        if (putTimes.length > 2 && typeof prop.setValuesAtTimes === "function") {
            try { prop.setValuesAtTimes(putTimes, putVals); batched = true; } catch (e1) { batched = false; }
        }
        if (!batched) {
            for (i = 0; i < plan.idx.length; i++) prop.setValueAtTime(putTimes[i], putVals[i]);
        }
        // Only the keys this call actually wrote may be re-styled, and they may
        // sit anywhere in a channel that already had keys.
        var idxList = indexWrittenKeys(prop, putTimes);
        var mapped = idxList.length === putTimes.length;
        if (mapped) markLinear(prop, idxList);
        if (!mapped && plan.idx.length < times.length) {
            // The written keys could not be matched back by time, so nothing can
            // be styled safely. Redo the channel frame-by-frame instead of
            // leaving keys under somebody else's curve.
            return rewriteChannel(prop, series, times, fd, dims, tol, KEY_MODE_EXACT, putTimes);
        }
        if (!mapped) return putTimes.length;
        var count = idxList.length;
        var check = shouldVerify(), unit, oi;
        fitLearn.seen++;
        if (plan.fit) {
            // Stored handles that were already proven unrecognised: write the
            // reduced keys instead of paying for another doomed read-back.
            if (fitLearn.handlesOff) return rewriteChannel(prop, series, times, fd, dims, tol, KEY_MODE_REDUCE, putTimes);
            var order = fitLearn.unit === 1 ? [1, 0] : [0, 1];
            for (oi = 0; oi < order.length; oi++) {
                unit = order[oi];
                var eases = buildRunEases(plan, series, times, dims, unit === 1);
                for (i = 0; i < count; i++) {
                    var ein = eases.ins[i] || easeFromSpeeds(null, dims, null, 0);
                    var eout = eases.outs[i] || easeFromSpeeds(null, dims, null, 0);
                    try { prop.setTemporalEaseAtKey(idxList[i], ein, eout); } catch (e) {}
                    markBezier(prop, idxList[i]);
                }
                // A unit already proven on this host is trusted, except on the
                // periodic spot-check, where it is confirmed again.
                if (fitLearn.unit === unit && !check) return count;
                if (verifyWritten(prop, plan, series, times, dims, tol)) {
                    fitLearn.unit = unit;
                    return count;
                }
                if (fitLearn.unit === unit) fitLearn.unit = -1;
            }
            fitLearn.handlesOff = true;
            return rewriteChannel(prop, series, times, fd, dims, tol, KEY_MODE_REDUCE, putTimes);
        } else if (plan.idx.length < times.length && check && !fitLearn.linearOff) {
            // A thinned channel is only correct if the host really interpolates
            // the way it was marked. If it does not, fall back to every frame.
            if (!verifyWritten(prop, plan, series, times, dims, tol)) {
                fitLearn.linearOff = true;
                return rewriteChannel(prop, series, times, fd, dims, tol, KEY_MODE_EXACT, putTimes);
            }
        }
        return count;
    }

    // Replaces everything this call wrote with a safer plan. The range is used
    // rather than remembered indices, so this works even when the times written
    // could not be matched back to keys.
    function rewriteChannel(prop, series, times, fd, dims, tol, mode, putTimes) {
        clearKeysInRange(prop, putTimes[0] - 1e-6, putTimes[putTimes.length - 1] + 1e-6);
        var plan = planKeys(series, mode, tol);
        return writePlan(prop, plan, series, times, fd, dims, tol);
    }

    // ------------------------------------------------------------------ simulation + bake

    function simulate(comp, layers, opts) {
        opts = opts || {};
        if (!comp) throw new Error("No composition.");
        var fd = comp.frameDuration;
        var t0 = opts.startTime !== undefined ? opts.startTime : comp.time;
        var tEnd = opts.endTime !== undefined ? opts.endTime : (st.useWorkArea ? comp.workAreaStart + comp.workAreaDuration : comp.duration);
        t0 = Math.round(t0 / fd) * fd; tEnd = Math.round(tEnd / fd) * fd;
        if (!(fd > 0)) throw new Error("The composition has no frame duration.");
        if (!(tEnd > t0)) throw new Error("The end of the range is at or before the start.");
        var frameCount = Math.floor((tEnd - t0) / fd + 0.5) + 1;
        if (frameCount > 3000) throw new Error("Range too long (" + frameCount + " frames). Use a work area.");
        if (!layers || !layers.length) throw new Error("Select the layers to simulate.");

        ensureCompData(comp);
        var q = QUALITY[st.quality - 1] || QUALITY[1];
        var world = nlWorld(comp.width, comp.height);
        world.gravityX = st.gravityX; world.gravityY = st.gravityY;
        world.airDrag = st.airDrag / 100 * 3;
        world.timeScale = st.timeScale || 1;
        world.wallTop = !!st.wallTop; world.wallBottom = !!st.wallBottom;
        world.wallLeft = !!st.wallLeft; world.wallRight = !!st.wallRight;
        world.collisions = st.collisions;
        world.substeps = q.sub; world.iterations = q.it; world.rounds = q.rounds;
        world.compStart = t0;
        if (st.waterOn) {
            world.water = { on: true, y: comp.height * st.waterLevel / 100, bottom: comp.height + 200, density: st.waterDensity, drag: st.waterDrag / 100 * 6 };
        }

        // Include selected layers plus any configured static/kinematic/sensor/aematic/dormant layers in comp
        var simLayers = [], seenIds = {}, li, sl, k;
        for (li = 0; li < layers.length; li++) {
            if (!seenIds[layers[li].id]) { seenIds[layers[li].id] = true; simLayers.push(layers[li]); }
        }
        for (k in compData.bodies) {
            if (!compData.bodies.hasOwnProperty(k)) continue;
            var bid = Number(k);
            if (seenIds[bid]) continue;
            var bt = compData.bodies[k].type;
            if (bt === "static" || bt === "kinematic" || bt === "sensor") {
                sl = layerById(comp, bid);
                if (sl) { seenIds[bid] = true; simLayers.push(sl); }
            }
        }

        var bodies = [], bodyById = {}, skipped = [], i, j, shapeCount = 0;
        var animSamples = {}; // for kinematic & aematic

        for (i = 0; i < simLayers.length; i++) {
            var L = simLayers[i];
            if (unsupportedLayer(L)) { skipped.push(L.name); continue; }
            var cfg = getBodyCfg(L.id);
            if (cfg.type === "dead") { skipped.push(L.name + " (dead)"); continue; }
            var pose = readBodyPose(L, t0);
            if (!pose) { skipped.push(L.name); continue; }

            var b = nlBody({
                id: L.id, layer: L, bodyType: cfg.type,
                x: pose.x, y: pose.y, a: pose.a, hw: pose.hw, hh: pose.hh, poly: pose.poly,
                density: cfg.density !== null ? cfg.density : st.density,
                restitution: (cfg.bounce !== null ? cfg.bounce : st.bounce) / 100,
                friction: (cfg.friction !== null ? cfg.friction : st.friction) / 100,
                gravScale: cfg.gravScale, colGroup: cfg.colGroup, wakeThreshold: cfg.wakeThreshold,
                aematicStiff: st.aematicStiff, aematicDamp: st.aematicDamp / 100
            });
            b.refLocal = pose.shape ? pose.refLocal : null;
            if (b.poly) shapeCount++;
            if (!b.isStatic && !b.isSensor && b.awake && st.inherit && st.mode === 1) {
                var t2 = t0 + fd, sgn = 1;
                if (t2 > comp.duration) { t2 = t0 - fd; sgn = -1; }
                var pose2 = pose.shape ? refPoseAt(L, t2, pose.refLocal) : readBodyPose(L, t2);
                if (pose2 && t2 >= 0) {
                    b.vx = (pose2.x - pose.x) / fd * sgn;
                    b.vy = (pose2.y - pose.y) / fd * sgn;
                    b.w = angleDiff(pose2.a, pose.a) / fd * sgn;
                    if (!isFinite(b.vx)) b.vx = 0; if (!isFinite(b.vy)) b.vy = 0; if (!isFinite(b.w)) b.w = 0;
                }
            }
            if (!st.rotation) { b.w = 0; b.invI = 0; }
            if (b.isKinematic || b.isAematic) {
                var sArr = [];
                for (j = 0; j < frameCount; j++) {
                    var sp2 = b.refLocal ? refPoseAt(L, t0 + j * fd, b.refLocal) : readBodyPose(L, t0 + j * fd);
                    sArr.push(sp2 ? { x: sp2.x, y: sp2.y, a: sp2.a } : { x: b.x, y: b.y, a: b.a });
                }
                animSamples[b.id] = sArr;
            }
            bodies.push(b);
            bodyById[L.id] = b;
        }

        var dynamicCount = 0;
        for (i = 0; i < bodies.length; i++) if (!bodies[i].isStatic && !bodies[i].isSensor) dynamicCount++;
        if (!dynamicCount) throw new Error("Every selected layer is Static, Dead, or Sensor. Make at least one Dynamic/Dormant/Aematic.");
        if (bodies.length > 150) throw new Error("Too many layers (" + bodies.length + "). Max 150.");

        world.bodies = bodies;

        var missingJoints = 0;
        for (i = 0; i < compData.joints.length; i++) {
            var jd = compData.joints[i];
            var JA = bodyById[jd.a], JB = jd.b === null ? null : bodyById[jd.b];
            if (!JA || (jd.b !== null && !JB)) { missingJoints++; continue; }
            if (JA.isStatic && (!JB || JB.isStatic)) { missingJoints++; continue; }
            var JJ = {
                type: jd.type, A: JA, B: JB, la: [jd.la[0], jd.la[1]], lb: [jd.lb[0], jd.lb[1]],
                rest: jd.rest, stiffness: 8 + jd.stiffness * 5, damping: jd.damping,
                motor: jd.motor, relAngle: jd.relAngle, axisAngle: jd.axisAngle || 0,
                minLimit: jd.minLimit, maxLimit: jd.maxLimit
            };
            if (!JB) JJ.worldB = [jd.lb[0], jd.lb[1]];
            world.joints.push(JJ);
            if (JB && (jd.type === "weld" || jd.type === "pivot" || jd.type === "wheel" || jd.type === "piston")) {
                world.noCollide[nlPairKey(JA.id, JB.id)] = true;
            }
        }

        for (i = 0; i < compData.grenades.length; i++) {
            var cg = compData.grenades[i];
            world.grenades.push({
                layer: cg.layerId ? layerById(comp, cg.layerId) : null,
                x: cg.x, y: cg.y, time: cg.time, radius: cg.radius, strength: cg.strength, upBias: cg.upBias, fired: false
            });
        }
        for (i = 0; i < compData.portals.length; i++) {
            var cp = compData.portals[i];
            world.portals.push({
                inLayer: cp.inLayerId ? layerById(comp, cp.inLayerId) : null,
                outLayer: cp.outLayerId ? layerById(comp, cp.outLayerId) : null,
                inX: cp.inX, inY: cp.inY, outX: cp.outX, outY: cp.outY,
                radius: cp.radius, velScale: cp.velScale, cooldown: cp.cooldown
            });
        }
        for (i = 0; i < compData.triggers.length; i++) {
            var ctr = compData.triggers[i];
            world.triggers.push({
                cond: ctr.cond, sourceId: ctr.sourceId, targetId: ctr.targetId,
                time: ctr.time, threshold: ctr.threshold, action: ctr.action,
                ix: ctr.ix, iy: ctr.iy, fired: false, flipped: false
            });
        }

        var originals = null;
        if (st.mode === 2) {
            originals = [];
            for (i = 0; i < bodies.length; i++) {
                var arr = [];
                for (j = 0; j < frameCount; j++) {
                    var op = bodies[i].refLocal ? refPoseAt(bodies[i].layer, t0 + j * fd, bodies[i].refLocal) : readBodyPose(bodies[i].layer, t0 + j * fd);
                    arr.push(op ? { x: op.x, y: op.y, a: op.a } : { x: bodies[i].x, y: bodies[i].y, a: bodies[i].a });
                }
                originals.push(arr);
            }
        }

        var ownRot = [];
        for (i = 0; i < bodies.length; i++) {
            var rotProp = trProp(bodies[i].layer, "ADBE Rotate Z"), values = [];
            if (st.mode === 2) {
                for (j = 0; j < frameCount; j++) values.push(rotProp ? rotProp.valueAtTime(t0 + j * fd, false) : 0);
            } else {
                values.push(rotProp ? rotProp.valueAtTime(t0, false) : 0);
            }
            ownRot.push(values);
        }

        var poses = [];
        for (i = 0; i < bodies.length; i++) poses.push([{ x: bodies[i].x, y: bodies[i].y, a: bodies[i].a }]);

        for (j = 1; j < frameCount; j++) {
            // Update Kinematic velocities & Aematic targets for this frame
            for (i = 0; i < bodies.length; i++) {
                var kb = bodies[i];
                if (kb.isKinematic && animSamples[kb.id]) {
                    var prevK = animSamples[kb.id][j - 1], curK = animSamples[kb.id][j];
                    kb.vx = (curK.x - prevK.x) / fd;
                    kb.vy = (curK.y - prevK.y) / fd;
                    kb.w = angleDiff(curK.a, prevK.a) / fd;
                    kb.x = curK.x; kb.y = curK.y; kb.a = curK.a;
                } else if (kb.isAematic && animSamples[kb.id]) {
                    var curA = animSamples[kb.id][j];
                    kb.targetX = curA.x; kb.targetY = curA.y; kb.targetA = curA.a;
                }
            }
            nlStep(world, fd, bodyById);
            for (i = 0; i < bodies.length; i++) {
                var bb = bodies[i];
                if (!isFinite(bb.x) || !isFinite(bb.y) || !isFinite(bb.a)) throw new Error("Simulation became unstable. Lower Gravity or use higher Quality.");
                poses[i].push({ x: bb.x, y: bb.y, a: bb.a });
            }
        }

        var order = [];
        for (i = 0; i < bodies.length; i++) if (!bodies[i].isStatic && !bodies[i].isSensor) order.push(i);
        order.sort(function (a, b) { return depthOf(bodies[a].layer) - depthOf(bodies[b].layer); });

        // Key budget. Tolerance is in px for Position and deg for Rotation.
        var keyMode = opts.keyMode || st.keyMode || KEY_MODE_REDUCE;
        var keyTol = opts.keyTolerance !== undefined ? Number(opts.keyTolerance) : Number(st.keyTolerance);
        if (!isFinite(keyTol) || keyTol < 0) keyTol = 0;
        var exactTotal = 0;
        resetFitLearn();

        var keys = 0, exprOff = 0, failed = [], cleared = 0;
        var frameTimes = [];
        for (j = 0; j < frameCount; j++) frameTimes.push(t0 + j * fd);

        // Writes one animated channel from its per-frame samples and returns how
        // many keys it cost. exactTotal counts what Exact mode would have cost,
        // so the panel can report the saving.
        function writeChannel(prop, series, times, mode, tol) {
            if (!prop || !series.length || !series[0].length) return 0;
            exactTotal += times.length;
            var plan = planKeys(series, mode, tol);
            return writePlan(prop, plan, series, times, fd, series.length, tol);
        }

        app.beginUndoGroup(NAME + ": Simulate");
        try {
            for (var oi = 0; oi < order.length; oi++) {
                var bi = order[oi], body = bodies[bi], layer = body.layer;
                try {
                    var props = bodyProps(layer), setRot = !!(st.rotation && props.rot);
                    for (var pi = 0; pi < props.pos.length; pi++) {
                        var pp = props.pos[pi];
                        if (pp.canSetExpression && pp.expressionEnabled) { pp.expressionEnabled = false; exprOff++; }
                        cleared += clearKeysInRange(pp, t0, tEnd);
                    }
                    if (setRot && props.rot.canSetExpression && props.rot.expressionEnabled) { props.rot.expressionEnabled = false; exprOff++; }
                    if (setRot) cleared += clearKeysInRange(props.rot, t0, tEnd);

                    var apProp = trProp(layer, "ADBE Anchor Point");
                    var scProp = trProp(layer, "ADBE Scale");
                    var posProp = trProp(layer, "ADBE Position");
                    var isSimple = !layer.parent && (!apProp || apProp.numKeys === 0) && (!scProp || scProp.numKeys === 0);
                    var ref = body.refLocal;
                    if (!ref) { var rect0 = layerRect(layer, t0); ref = [rect0.left + rect0.width / 2, rect0.top + rect0.height / 2]; }
                    var anc0 = apProp ? apProp.valueAtTime(t0, false) : [0, 0, 0];
                    var scl0 = scProp ? scProp.valueAtTime(t0, false) : [100, 100];
                    var dxRef = (ref[0] - anc0[0]) * (scl0[0] / 100);
                    var dyRef = (ref[1] - anc0[1]) * ((scl0.length > 1 ? scl0[1] : scl0[0]) / 100);
                    var pos0 = posProp ? posProp.valueAtTime(t0, false) : [0, 0];
                    var hasZ = pos0 && pos0.length > 2;
                    var posZ = hasZ ? pos0[2] : 0;
                    var sep = !!(posProp && posProp.dimensionsSeparated);

                    var rotVals = [], posVals = [], pos0Vals = [], pos1Vals = [];
                    var prevRot = ownRot[bi][0], prevOwnWorld = null, ownTurn = 0;
                    for (j = 0; j < frameCount; j++) {
                        var t = frameTimes[j], sp = poses[bi][j], outX = sp.x, outY = sp.y, outA = sp.a;
                        if (st.mode === 2) {
                            var op2 = originals[bi][j], s0 = poses[bi][0];
                            outX = op2.x + (sp.x - s0.x); outY = op2.y + (sp.y - s0.y);
                            ownTurn = prevOwnWorld === null ? op2.a : ownTurn + angleDiff(op2.a, prevOwnWorld);
                            prevOwnWorld = op2.a; outA = ownTurn;
                        }
                        var turn = sp.a - poses[bi][0].a;
                        if (st.mode === 2) outA += turn;
                        var rotDeg = ownRot[bi][st.mode === 2 ? j : 0] + turn * 180 / Math.PI;
                        if (setRot && layer.parent) {
                            var flip = scProp && scProp.valueAtTime(t, false)[0] < 0 ? Math.PI : 0;
                            var local = localAngleForWorld(layer, (st.mode === 2 ? outA : sp.a) + flip, t) * 180 / Math.PI;
                            rotDeg = local + 360 * Math.round((prevRot - local) / 360);
                        }
                        prevRot = rotDeg;
                        if (setRot) rotVals.push(rotDeg);

                        if (isSimple) {
                            var rr = (setRot ? rotDeg : ownRot[bi][st.mode === 2 ? j : 0]) * Math.PI / 180;
                            var cr = Math.cos(rr), sr = Math.sin(rr);
                            var px = outX - (cr * dxRef - sr * dyRef);
                            var py = outY - (sr * dxRef + cr * dyRef);
                            if (sep) { pos0Vals.push(px); pos1Vals.push(py); }
                            else { posVals.push(hasZ ? [px, py, posZ] : [px, py]); }
                        } else {
                            writePoseAt(comp, layer, t, outX, outY, rotDeg, setRot, ref);
                        }
                    }
                    if (!isSimple) {
                        var exactPerFrame = frameCount * (props.pos.length + (setRot ? 1 : 0));
                        keys += exactPerFrame; exactTotal += exactPerFrame;
                    } else {
                        if (setRot && props.rot) keys += writeChannel(props.rot, [rotVals], frameTimes, keyMode, keyTol);
                        if (sep) {
                            if (props.pos[0]) keys += writeChannel(props.pos[0], [pos0Vals], frameTimes, keyMode, keyTol);
                            if (props.pos[1]) keys += writeChannel(props.pos[1], [pos1Vals], frameTimes, keyMode, keyTol);
                        } else if (props.pos[0]) {
                            var xs = [], ys = [], zs = [];
                            for (j = 0; j < posVals.length; j++) {
                                xs.push(posVals[j][0]); ys.push(posVals[j][1]);
                                zs.push(hasZ ? posVals[j][2] : 0);
                            }
                            keys += writeChannel(props.pos[0], hasZ ? [xs, ys, zs] : [xs, ys], frameTimes, keyMode, keyTol);
                        }
                    }
                } catch (err) { failed.push(layer.name + " (" + (err && err.message ? err.message : err) + ")"); }
            }
        } finally { app.endUndoGroup(); }

        return {
            bodies: bodies.length, dynamic: dynamicCount, shapes: shapeCount,
            frames: frameCount, keys: keys, exact: exactTotal, mode: keyMode, tol: keyTol,
            cleared: cleared, skipped: skipped, failed: failed,
            exprOff: exprOff, missingJoints: missingJoints, start: t0, end: tEnd
        };
    }

    // ------------------------------------------------------------------ Sample Scene Builders

    function buildSampleScene(comp, sampleId) {
        if (!comp) throw new Error("Open or create a composition first.");
        ensureCompData(comp);
        compData = freshCompData();
        var w = comp.width || 1280, h = comp.height || 720;
        var created = [];

        function addBox(name, col, x, y, bw, bh, type, extra) {
            var L = comp.layers.addSolid(col, name, bw, bh, 1);
            L.property("ADBE Transform Group").property("ADBE Position").setValue([x, y]);
            var cfg = extra || {};
            cfg.type = type || "dynamic";
            if (cfg.type !== "dynamic" || extra) setBodyCfg(L.id, cfg);
            L.selected = true;
            created.push(L);
            return L;
        }

        app.beginUndoGroup(NAME + ": Sample " + sampleId);
        try {
            var i;
            for (i = 1; i <= comp.numLayers; i++) comp.layer(i).selected = false;

            if (sampleId === "stack") {
                addBox("Floor", [0.3, 0.3, 0.35], w / 2, h - 40, w * 0.8, 30, "static");
                for (i = 0; i < 4; i++) addBox("Box " + (i + 1), [0.2 + i * 0.2, 0.6, 0.9 - i * 0.15], w / 2 + (i % 2 ? 10 : -10), 100 + i * 95, 80, 80, "dynamic");
                st.gravityY = 980; st.waterOn = false;
            } else if (sampleId === "cradle") {
                var a1 = addBox("Bob 1", [0.9, 0.4, 0.2], w / 2 - 120, 320, 60, 60, "dynamic");
                var a2 = addBox("Bob 2", [0.2, 0.7, 0.9], w / 2, 320, 60, 60, "dynamic");
                compData.joints.push({ id: 1, type: "distance", a: a1.id, b: null, la: [0, 0], lb: [w / 2 - 120, 120], rest: 200, stiffness: 40, damping: 0.2, motor: 0, relAngle: 0, axisAngle: 0, minLimit: -120, maxLimit: 120 });
                compData.joints.push({ id: 2, type: "distance", a: a2.id, b: null, la: [0, 0], lb: [w / 2, 120], rest: 200, stiffness: 40, damping: 0.2, motor: 0, relAngle: 0, axisAngle: 0, minLimit: -120, maxLimit: 120 });
                st.gravityY = 980; st.waterOn = false;
            } else if (sampleId === "pistonWheel") {
                addBox("Ground", [0.3, 0.3, 0.35], w / 2, h - 40, w * 0.8, 30, "static");
                var pSlider = addBox("Piston Slider", [0.9, 0.7, 0.2], w / 2 - 120, 250, 70, 70, "dynamic");
                compData.joints.push({ id: 1, type: "piston", a: pSlider.id, b: null, la: [0, 0], lb: [w / 2 - 120, 250], rest: 0, stiffness: 40, damping: 0.2, motor: 140, relAngle: 0, axisAngle: 90, minLimit: -100, maxLimit: 140 });
                var wheel = addBox("Motor Wheel", [0.2, 0.85, 0.5], w / 2 + 120, 320, 90, 90, "dynamic");
                compData.joints.push({ id: 2, type: "wheel", a: wheel.id, b: null, la: [0, 0], lb: [w / 2 + 120, 320], rest: 0, stiffness: 40, damping: 0.2, motor: Math.PI, relAngle: 0, axisAngle: 0, minLimit: -120, maxLimit: 120 });
                st.gravityY = 980; st.waterOn = false;
            } else if (sampleId === "blob") {
                addBox("Floor", [0.3, 0.3, 0.35], w / 2, h - 40, w * 0.8, 30, "static");
                var b1 = addBox("Blob TL", [0.9, 0.3, 0.6], w / 2 - 50, 140, 50, 50, "dynamic");
                var b2 = addBox("Blob TR", [0.9, 0.3, 0.6], w / 2 + 50, 140, 50, 50, "dynamic");
                var b3 = addBox("Blob BR", [0.9, 0.3, 0.6], w / 2 + 50, 240, 50, 50, "dynamic");
                var b4 = addBox("Blob BL", [0.9, 0.3, 0.6], w / 2 - 50, 240, 50, 50, "dynamic");
                var nodes = [b1, b2, b3, b4], jid = 1;
                for (i = 0; i < nodes.length; i++) {
                    for (var k = i + 1; k < nodes.length; k++) {
                        var pa = readBodyPose(nodes[i], 0), pb = readBodyPose(nodes[k], 0);
                        compData.joints.push({ id: jid++, type: "blob", a: nodes[i].id, b: nodes[k].id, la: [0, 0], lb: [0, 0], rest: dist2(pa.x, pa.y, pb.x, pb.y), stiffness: 65, damping: 0.25, motor: 0, relAngle: 0, axisAngle: 0, minLimit: -120, maxLimit: 120 });
                    }
                }
                st.gravityY = 980; st.waterOn = false;
            } else if (sampleId === "water") {
                addBox("Cork (Light)", [0.9, 0.8, 0.4], w / 2 - 90, h * 0.75, 80, 80, "dynamic", { density: 0.3 });
                addBox("Iron (Heavy)", [0.4, 0.45, 0.55], w / 2 + 90, h * 0.25, 80, 80, "dynamic", { density: 2.5 });
                st.gravityY = 980; st.waterOn = true; st.waterLevel = 45; st.waterDensity = 1.0; st.waterDrag = 70;
            } else if (sampleId === "grenade") {
                addBox("Floor", [0.3, 0.3, 0.35], w / 2, h - 40, w * 0.9, 30, "static");
                for (i = 0; i < 4; i++) addBox("Dormant " + (i + 1), [0.85, 0.5, 0.2], w / 2 - 90 + i * 60, h - 100, 50, 50, "dormant");
                var emitter = comp.layers.addNull(1);
                emitter.name = "Grenade Null";
                emitter.property("ADBE Transform Group").property("ADBE Position").setValue([w / 2, h - 80]);
                compData.grenades.push({ id: 1, name: "Blast 1", layerId: emitter.id, x: w / 2, y: h - 80, time: 0.4, radius: 400, strength: 1400, upBias: 35 });
                st.gravityY = 980; st.waterOn = false;
            } else if (sampleId === "portal") {
                var pIn = comp.layers.addNull(1); pIn.name = "Portal IN";
                pIn.property("ADBE Transform Group").property("ADBE Position").setValue([w / 2, h - 120]);
                var pOut = comp.layers.addNull(1); pOut.name = "Portal OUT";
                pOut.property("ADBE Transform Group").property("ADBE Position").setValue([w / 2, 100]);
                addBox("Portal Ball", [0.2, 0.9, 0.8], w / 2, 140, 60, 60, "dynamic");
                compData.portals.push({ id: 1, name: "Loop", inLayerId: pIn.id, outLayerId: pOut.id, inX: w / 2, inY: h - 120, outX: w / 2, outY: 100, radius: 55, velScale: 1, cooldown: 15 });
                st.gravityY = 980; st.waterOn = false;
            } else if (sampleId === "triggermatic") {
                addBox("Floor", [0.3, 0.3, 0.35], w / 2, h - 40, w * 0.9, 30, "static");
                var sensor = addBox("Trigger Sensor", [0.2, 0.9, 0.4], w / 2 - 120, h / 2, 120, 60, "sensor");
                addBox("Dropper", [0.3, 0.6, 1.0], w / 2 - 120, 100, 60, 60, "dynamic");
                var sleeper = addBox("Sleeper", [1.0, 0.4, 0.4], w / 2 + 120, h / 2, 70, 70, "dormant");
                compData.triggers.push({ id: 1, name: "Wake on Sensor", cond: "onEnterSensor", sourceId: sensor.id, targetId: sleeper.id, time: 0, threshold: 0, action: "wake", ix: 0, iy: 0 });
                st.gravityY = 980; st.waterOn = false;
            } else if (sampleId === "aematic") {
                addBox("Obstacle", [0.35, 0.35, 0.4], w / 2, h / 2 + 40, 260, 40, "static");
                var aem = addBox("Aematic Box", [0.95, 0.35, 0.75], w / 2 - 220, h / 2, 80, 80, "aematic");
                var ap = aem.property("ADBE Transform Group").property("ADBE Position");
                ap.setValueAtTime(0, [w / 2 - 220, h / 2, 0]);
                ap.setValueAtTime(2, [w / 2 + 220, h / 2, 0]);
                st.gravityY = 0; st.waterOn = false;
            }
            saveCompData();
            saveState();
        } finally {
            app.endUndoGroup();
        }
        return created.length;
    }

    // ------------------------------------------------------------------ self test

    function runSelfTest() {
        var failures = 0;
        function check(name, ok, detail) {
            if (ok) writeLn("ok   " + name + (detail ? "  " + detail : ""));
            else { failures++; writeLn("FAIL " + name + (detail ? "  " + detail : "")); }
        }
        function newComp(name, w, h, dur) {
            var c = app.project.items.addComp(name, w, h, 1, dur, 25);
            c.time = 0;
            return c;
        }
        function setPos(L, x, y) { L.property("ADBE Transform Group").property("ADBE Position").setValue([x, y]); }
        function resetState(comp, over) {
            st = defaultState();
            for (var k in over) if (over.hasOwnProperty(k)) st[k] = over[k];
            compData = freshCompData(); compDataId = comp.id; compDataComp = comp; compDataRaw = "";
            try { comp.comment = ""; } catch (e) {}
        }

        // 1. Stack + Static floor
        var c1 = newComp("Stack", 800, 600, 3);
        var A = c1.layers.addSolid([1, 0.4, 0.2], "A", 100, 100, 1);
        var B = c1.layers.addSolid([0.2, 0.55, 1], "B", 140, 80, 1);
        setPos(A, 400, 100); setPos(B, 400, 330);
        resetState(c1, { gravityY: 980, bounce: 25, friction: 60, inherit: false, quality: 2 });
        simulate(c1, [A, B], { startTime: 0, endTime: 2 });
        var pa = readPose(A, 1.96), pb = readPose(B, 1.96);
        check("1. stack order", pa.y < pb.y - 60, "A=" + pa.y + " B=" + pb.y);
        check("1. stack rests on floor", Math.abs(pb.y - 560) < 8, "B=" + pb.y);

        // 2. 7 Body Types: Kinematic pushes Dynamic, Dormant wakes, Dead ignored, Aematic springs
        var c2 = newComp("BodyTypes", 800, 600, 3);
        var K = c2.layers.addSolid([1, 1, 0], "Kin", 80, 80, 1);
        var kp = K.property("ADBE Transform Group").property("ADBE Position");
        kp.setValueAtTime(0, [200, 300, 0]); kp.setValueAtTime(1, [500, 300, 0]);
        var D = c2.layers.addSolid([0, 1, 1], "Dorm", 80, 80, 1);
        setPos(D, 350, 300);
        var DeadL = c2.layers.addSolid([0.5, 0.5, 0.5], "Dead", 80, 80, 1);
        setPos(DeadL, 350, 100);
        resetState(c2, { gravityY: 0, inherit: false, quality: 2 });
        setBodyCfg(K.id, { type: "kinematic" });
        setBodyCfg(D.id, { type: "dormant", wakeThreshold: 5 });
        setBodyCfg(DeadL.id, { type: "dead" });
        simulate(c2, [K, D, DeadL], { startTime: 0, endTime: 1 });
        var pd = readPose(D, 0.96);
        check("2. kinematic wakes & pushes dormant", pd.x > 420, "D.x=" + pd.x);
        check("2. dead layer not keyed", DeadL.property("ADBE Transform Group").property("ADBE Position").numKeys === 0);

        // 3. Piston Joint + Wheel Joint
        var c3 = newComp("PistonWheel", 800, 600, 3);
        var P = c3.layers.addSolid([1, 0.5, 0], "Piston", 60, 60, 1);
        setPos(P, 200, 300);
        var Wl = c3.layers.addSolid([0.5, 0.5, 1], "Wheel", 80, 80, 1);
        setPos(Wl, 600, 300);
        resetState(c3, { gravityY: 0, collisions: false, inherit: false, quality: 2 });
        compData.joints.push({ id: 1, type: "piston", a: P.id, b: null, la: [0, 0], lb: [200, 300], rest: 0, stiffness: 40, damping: 0.2, motor: 200, relAngle: 0, axisAngle: 0, minLimit: -50, maxLimit: 100 });
        compData.joints.push({ id: 2, type: "wheel", a: Wl.id, b: null, la: [0, 0], lb: [600, 300], rest: 0, stiffness: 40, damping: 0.2, motor: Math.PI, relAngle: 0, axisAngle: 0, minLimit: -120, maxLimit: 120 });
        simulate(c3, [P, Wl], { startTime: 0, endTime: 1 });
        var pp3 = readPose(P, 0.96), pw3 = readPose(Wl, 0.48);
        check("3. piston slides along X and hits limit", pp3.x > 250 && pp3.x <= 306 && Math.abs(pp3.y - 300) < 4, "x=" + pp3.x + " y=" + pp3.y);
        check("3. wheel spins", Math.abs(angleDiff(pw3.a, 1.5)) < 0.35, "angle=" + pw3.a);

        // 4. Blob Joint
        var c4 = newComp("Blob", 800, 600, 3);
        var bA = c4.layers.addSolid([1, 0, 1], "BA", 50, 50, 1);
        var bB = c4.layers.addSolid([1, 0, 1], "BB", 50, 50, 1);
        setPos(bA, 350, 150); setPos(bB, 450, 150);
        resetState(c4, { gravityY: 980, inherit: false, quality: 2 });
        compData.joints.push({ id: 1, type: "blob", a: bA.id, b: bB.id, la: [0, 0], lb: [0, 0], rest: 100, stiffness: 50, damping: 0.25, motor: 0, relAngle: 0, axisAngle: 0, minLimit: -120, maxLimit: 120 });
        simulate(c4, [bA, bB], { startTime: 0, endTime: 1.5 });
        var pba = readPose(bA, 1.48), pbb = readPose(bB, 1.48);
        check("4. blob keeps soft cluster together", dist2(pba.x, pba.y, pbb.x, pbb.y) < 160 && pba.y > 400, "dist=" + dist2(pba.x, pba.y, pbb.x, pbb.y));

        // 5. Waterlike buoyancy
        var c5 = newComp("Water", 800, 600, 3);
        var F = c5.layers.addSolid([0.3, 0.8, 1], "F", 100, 100, 1);
        setPos(F, 400, 500);
        resetState(c5, { gravityY: 980, density: 0.4, collisions: false, rotation: false, inherit: false, waterOn: true, waterLevel: 50, waterDensity: 1, waterDrag: 70 });
        simulate(c5, [F], { startTime: 0, endTime: 2.5 });
        var pf = readPose(F, 2.48);
        check("5. water floats up", pf.y < 460 && pf.y > 100, "y=" + pf.y);

        // 6. Grenade + Dormant
        var c6 = newComp("Grenade", 800, 600, 2);
        var G = c6.layers.addSolid([1, 0.2, 0.2], "G", 60, 60, 1);
        setPos(G, 450, 300);
        resetState(c6, { gravityY: 0, collisions: false, inherit: false });
        setBodyCfg(G.id, { type: "dormant" });
        compData.grenades.push({ id: 1, name: "G1", layerId: null, x: 400, y: 300, time: 0.2, radius: 300, strength: 800, upBias: 0 });
        simulate(c6, [G], { startTime: 0, endTime: 1 });
        var pg = readPose(G, 0.96);
        check("6. grenade blasts dormant body", pg.x > 600, "x=" + pg.x);

        // 7. Teleportation Portal
        var c7 = newComp("Portal", 800, 600, 2);
        var PB = c7.layers.addSolid([0, 1, 0.5], "Ball", 40, 40, 1);
        setPos(PB, 400, 200);
        resetState(c7, { gravityY: 980, collisions: false, inherit: false });
        compData.portals.push({ id: 1, name: "P1", inLayerId: null, outLayerId: null, inX: 400, inY: 350, outX: 150, outY: 100, radius: 60, velScale: 1, cooldown: 15 });
        simulate(c7, [PB], { startTime: 0, endTime: 1 });
        var ppb = readPose(PB, 0.96);
        check("7. teleportation moves body to exit X", Math.abs(ppb.x - 150) < 10, "x=" + ppb.x);

        // 8. Triggermatic (Sensor wakes Dormant)
        var c8 = newComp("Trigger", 800, 600, 2);
        var Sen = c8.layers.addSolid([0, 1, 0], "Sensor", 100, 60, 1);
        var Drop = c8.layers.addSolid([0, 0.5, 1], "Drop", 50, 50, 1);
        var Slp = c8.layers.addSolid([1, 0, 0], "Slp", 50, 50, 1);
        setPos(Sen, 200, 250); setPos(Drop, 200, 100); setPos(Slp, 600, 100);
        resetState(c8, { gravityY: 980, inherit: false });
        setBodyCfg(Sen.id, { type: "sensor" });
        setBodyCfg(Slp.id, { type: "dormant" });
        compData.triggers.push({ id: 1, name: "T1", cond: "onEnterSensor", sourceId: Sen.id, targetId: Slp.id, time: 0, threshold: 0, action: "wake", ix: 0, iy: 0 });
        simulate(c8, [Sen, Drop, Slp], { startTime: 0, endTime: 1.5 });
        var pslp = readPose(Slp, 1.48);
        check("8. triggermatic sensor wakes dormant", pslp.y > 400, "Slp.y=" + pslp.y);

        // 9. Sample builder
        var c9 = newComp("Sample", 1280, 720, 3);
        var cnt = buildSampleScene(c9, "blob");
        check("9. sample builder creates blob cluster", cnt === 5 && compData.joints.length === 6, "layers=" + cnt + " joints=" + compData.joints.length);

        // 10. Shape-based collisions: Circle on ramp + Concave L-shape cutout
        if (typeof c9.layers.addShape === "function") {
            var c10 = newComp("Shapes", 800, 600, 3);
            var Ramp = c10.layers.addSolid([0.4, 0.4, 0.4], "Ramp", 340, 20, 1);
            setPos(Ramp, 230, 320);
            Ramp.property("ADBE Transform Group").property("ADBE Rotate Z").setValue(22);
            var Ball = c10.layers.addShape();
            Ball.name = "Circle";
            var bGrp = Ball.property("ADBE Root Vectors Group").addProperty("ADBE Vector Group");
            var bEll = bGrp.property("ADBE Vectors Group").addProperty("ADBE Vector Shape - Ellipse");
            bEll.property("ADBE Vector Ellipse Size").setValue([60, 60]);
            setPos(Ball, 140, 200);

            // Concave L-shape: outer box [-100,-100]..[100,100] with top-right [-40,-100]..[100,40] cut out
            var LShape = c10.layers.addShape();
            LShape.name = "LShape";
            var lGrp = LShape.property("ADBE Root Vectors Group").addProperty("ADBE Vector Group");
            var lPath = lGrp.property("ADBE Vectors Group").addProperty("ADBE Vector Shape - Group");
            lPath.property("ADBE Vector Shape").setValue({
                vertices: [[-100, -100], [-40, -100], [-40, 40], [100, 40], [100, 100], [-100, 100]],
                inTangents: [], outTangents: [], closed: true
            });
            setPos(LShape, 600, 450);

            var SmallBox = c10.layers.addSolid([1, 0.5, 0], "SmallBox", 40, 40, 1);
            setPos(SmallBox, 630, 300);

            resetState(c10, { gravityY: 980, bounce: 10, friction: 40, inherit: false, quality: 2 });
            setBodyCfg(Ramp.id, { type: "static" });
            setBodyCfg(LShape.id, { type: "static" });
            simulate(c10, [Ramp, Ball, LShape, SmallBox], { startTime: 0, endTime: 1.5 });
            var pBall = readBodyPose(Ball, 1.48);
            var ballRot = Ball.property("ADBE Transform Group").property("ADBE Rotate Z").valueAtTime(1.48, false);
            var pSmall = readPose(SmallBox, 1.48);
            check("10a. circle rolls down ramp", pBall.x > 260 && ballRot > 180, "x=" + pBall.x + " rot=" + ballRot);
            check("10b. box enters concave L-shape cutout", pSmall.y > 430 && pSmall.y < 490, "y=" + pSmall.y);

            // 11. Arch via Merge Paths Subtract (Rect 200x120 minus Ellipse 100x100 at bottom)
            var c11 = newComp("ArchMerge", 800, 600, 3);
            var Arch = c11.layers.addShape();
            Arch.name = "Arch";
            var aGrp = Arch.property("ADBE Root Vectors Group").addProperty("ADBE Vector Group");
            var aVec = aGrp.property("ADBE Vectors Group");
            var aRect = aVec.addProperty("ADBE Vector Shape - Rect");
            aRect.property("ADBE Vector Rect Size").setValue([200, 120]);
            var aEll = aVec.addProperty("ADBE Vector Shape - Ellipse");
            aEll.property("ADBE Vector Ellipse Size").setValue([100, 100]);
            aEll.property("ADBE Vector Ellipse Position").setValue([0, 60]);
            var aMerge = aVec.addProperty("ADBE Vector Filter - Merge");
            aMerge.property("ADBE Vector Merge Type").setValue(4);
            setPos(Arch, 400, 300);

            var Peg = c11.layers.addSolid([1, 0.8, 0], "Peg", 50, 40, 1);
            setPos(Peg, 400, 580);
            resetState(c11, { gravityY: 980, bounce: 0, friction: 60, inherit: false, quality: 2 });
            setBodyCfg(Peg.id, { type: "static" });
            simulate(c11, [Arch, Peg], { startTime: 0, endTime: 1.5 });
            var pArch = readBodyPose(Arch, 1.48);
            // Arch bottom is y_center + 60, cutout top is y_center + 10. Resting on Peg (top at 560), Arch center should settle around ~550 (> 520), NOT 500!
            check("11. arch cutout fits over peg (Merge Subtract)", pArch.y > 515, "Arch.y=" + pArch.y);
        }

        writeLn("GravityCraft self-test: " + (failures === 0 ? "ALL PASSED" : failures + " FAILED"));
        if (failures > 0) throw new Error("Self-test failed: " + failures);
    }

    // ------------------------------------------------------------------ panel

    function buildUI() {
        var docked = host instanceof Panel;
        var W = 312, LBL = 72, ED = 40, GAP = 6;
        var ui = {}, statusBox = null, infoBox = null, helpWin = null;
        var bodyList = null, bodyIds = [], jointList = null, jointIds = [];
        var grenadeList = null, grenadeIds = [], portalList = null, portalIds = [];
        var trigList = null, trigIds = [];
        var fitSliders = [], fitMenus = [], fitHalves = [], fitFull = [];

        function fmt(v, dec) { return String(roundTo(v, dec)); }
        function plural(n, one, many) { return n + " " + (n === 1 ? one : many); }

        function row(parent) {
            var g = parent.add("group");
            g.orientation = "row"; g.alignment = ["fill", "top"]; g.alignChildren = ["fill", "center"];
            g.spacing = GAP; g.margins = 0;
            return g;
        }

        function section(parent, title) {
            var p = parent.add("panel", undefined, title);
            p.orientation = "column"; p.alignment = ["fill", "top"]; p.alignChildren = ["fill", "top"];
            p.spacing = 2; p.margins = [8, 14, 8, 6];
            return p;
        }

        function numRow(parent, key, text, tip) {
            var spec = NUM[key], g = row(parent);
            var l = g.add("statictext", undefined, text);
            l.alignment = ["left", "center"]; l.preferredSize = [LBL, -1]; l.helpTip = tip;
            var s = g.add("slider", undefined, st[key], spec.min, spec.max);
            s.alignment = ["fill", "center"]; s.preferredSize = [60, -1]; s.helpTip = tip;
            var e = g.add("edittext", undefined, fmt(st[key], spec.dec));
            e.alignment = ["left", "center"]; e.preferredSize = [ED, -1]; e.helpTip = tip;
            s.onChanging = function () { e.text = fmt(clamp(s.value, spec.min, spec.max), spec.dec); };
            s.onChange = function () {
                var v = roundTo(clamp(s.value, spec.min, spec.max), spec.dec);
                s.value = v; e.text = fmt(v, spec.dec); setValue(key, v);
            };
            e.onChange = function () {
                var v = parseFloat(e.text); if (!isFinite(v)) v = st[key];
                v = roundTo(clamp(v, spec.min, spec.max), spec.dec);
                e.text = fmt(v, spec.dec); s.value = v; setValue(key, v);
            };
            ui[key] = { set: function (v) { s.value = v; e.text = fmt(v, spec.dec); }, enable: function (on) { l.enabled = on; s.enabled = on; e.enabled = on; } };
            fitSliders.push(s);
        }

        function checkRow(parent, key, text, tip) {
            var c = parent.add("checkbox", undefined, text);
            c.value = !!st[key]; c.alignment = ["fill", "top"]; c.helpTip = tip;
            c.onClick = function () { setValue(key, !!c.value); };
            ui[key] = { set: function (v) { c.value = !!v; }, enable: function (on) { c.enabled = on; } };
            return c;
        }

        function checkPair(parent, k1, t1, tip1, k2, t2, tip2) {
            var g = row(parent); g.alignChildren = ["fill", "center"];
            function one(k, text, tip) {
                var c = g.add("checkbox", undefined, text);
                c.value = !!st[k]; c.alignment = ["fill", "top"]; c.helpTip = tip;
                c.onClick = function () { setValue(k, !!c.value); };
                ui[k] = { set: function (v) { c.value = !!v; }, enable: function (on) { c.enabled = on; } };
            }
            one(k1, t1, tip1); one(k2, t2, tip2);
        }

        function menuRow(parent, key, text, tip) {
            var g = row(parent);
            var l = g.add("statictext", undefined, text);
            l.alignment = ["left", "center"]; l.preferredSize = [LBL, -1]; l.helpTip = tip;
            var d = g.add("dropdownlist", undefined, MENU[key].labels);
            d.alignment = ["fill", "center"]; d.selection = st[key] - 1; d.helpTip = tip;
            d.onChange = function () { if (!d.selection) { d.selection = st[key] - 1; return; } setValue(key, d.selection.index + 1); };
            ui[key] = { set: function (v) { d.selection = v - 1; }, enable: function (on) { l.enabled = on; d.enabled = on; } };
            fitMenus.push(d);
            return d;
        }

        function setValue(key, v) { st[key] = v; saveState(); updateEnabled(); }
        function numPair(parent, k1, t1, k2, t2) {
            var g = row(parent); g.alignChildren = ["fill", "center"];
            function one(k, text) {
                var spec = NUM[k];
                var l = g.add("statictext", undefined, text);
                l.alignment = ["left", "center"]; l.preferredSize = [54, -1];
                var e = g.add("edittext", undefined, fmt(st[k], spec.dec));
                e.alignment = ["fill", "center"]; e.preferredSize = [42, -1];
                e.onChange = function () {
                    var v = parseFloat(e.text); if (!isFinite(v)) v = st[k];
                    v = roundTo(clamp(v, spec.min, spec.max), spec.dec);
                    e.text = fmt(v, spec.dec); setValue(k, v);
                };
                ui[k] = { set: function (v) { e.text = fmt(v, spec.dec); }, enable: function (on) { l.enabled = on; e.enabled = on; } };
            }
            one(k1, t1); one(k2, t2);
        }
        function say(text) { if (statusBox) statusBox.text = String(text); }
        function actionButton(parent, text, tip) { var b = parent.add("button", undefined, text); b.alignment = ["fill", "center"]; b.helpTip = tip; return b; }
        function buttonsRow(parent) { var g = row(parent); g.alignChildren = ["fill", "center"]; g.alignment = ["fill", "top"]; return g; }

        function updateEnabled() {
            var water = !!st.waterOn;
            if (ui.waterLevel) ui.waterLevel.enable(water);
            if (ui.waterDensity) ui.waterDensity.enable(water);
            if (ui.waterDrag) ui.waterDrag.enable(water);
            if (ui.inherit) ui.inherit.enable(st.mode === 1);
            if (ui.keyTolerance) ui.keyTolerance.enable(st.keyMode !== KEY_MODE_EXACT);
            var jt = JOINT_TYPES[st.jointType - 1];
            if (ui.pistonAxis) ui.pistonAxis.enable(jt === "piston");
            if (ui.pistonMin) ui.pistonMin.enable(jt === "piston");
            if (ui.pistonMax) ui.pistonMax.enable(jt === "piston");
            if (ui.motor) ui.motor.enable(jt === "wheel" || jt === "piston");
            if (ui.stiffness) ui.stiffness.enable(jt === "spring" || jt === "blob");
            if (ui.jointDamp) ui.jointDamp.enable(jt === "spring" || jt === "blob");
        }

        function refreshLists() {
            var comp = targetComp(), sel = selectedLayersOf(comp), i;
            if (comp) ensureCompData(comp);
            if (infoBox) {
                if (!comp) infoBox.text = "Open a composition.";
                else if (!sel.length) infoBox.text = "Comp: " + comp.name + " (select layers)";
                else infoBox.text = comp.name + ": " + plural(sel.length, "layer", "layers") + " selected";
            }
            if (bodyList) {
                bodyList.removeAll(); bodyIds = [];
                if (comp && compData) {
                    for (var k in compData.bodies) {
                        if (!compData.bodies.hasOwnProperty(k)) continue;
                        var id = Number(k), cfg = compData.bodies[k];
                        bodyIds.push(id);
                        bodyList.add("item", layerName(comp, id) + " [" + cfg.type + ", grp " + cfg.colGroup + "]");
                    }
                }
            }
            if (jointList) {
                jointList.removeAll(); jointIds = [];
                if (comp && compData) {
                    for (i = 0; i < compData.joints.length; i++) {
                        var j = compData.joints[i];
                        jointIds.push(j.id);
                        jointList.add("item", j.type + ": " + layerName(comp, j.a) + " <-> " + (j.b ? layerName(comp, j.b) : "World"));
                    }
                }
            }
            if (grenadeList) {
                grenadeList.removeAll(); grenadeIds = [];
                if (comp && compData) {
                    for (i = 0; i < compData.grenades.length; i++) {
                        var g = compData.grenades[i];
                        grenadeIds.push(g.id);
                        grenadeList.add("item", g.name + " @ " + g.time + "s (r=" + g.radius + ")");
                    }
                }
            }
            if (portalList) {
                portalList.removeAll(); portalIds = [];
                if (comp && compData) {
                    for (i = 0; i < compData.portals.length; i++) {
                        var p = compData.portals[i];
                        portalIds.push(p.id);
                        portalList.add("item", p.name + ": " + (p.inLayerId ? layerName(comp, p.inLayerId) : "pt") + " -> " + (p.outLayerId ? layerName(comp, p.outLayerId) : "pt"));
                    }
                }
            }
            if (trigList) {
                trigList.removeAll(); trigIds = [];
                if (comp && compData) {
                    for (i = 0; i < compData.triggers.length; i++) {
                        var tr = compData.triggers[i];
                        trigIds.push(tr.id);
                        trigList.add("item", tr.cond + " -> " + tr.action);
                    }
                }
            }
        }

        // ---------------------------------------------------------------- UI Window
        var win = docked ? host : new Window("palette", NAME + " " + VERSION, undefined, { resizeable: true });
        win.orientation = "column"; win.alignChildren = ["fill", "top"]; win.spacing = 4;
        win.margins = docked ? [3, 3, 3, 3] : [8, 8, 8, 8];
        if (!docked) win.preferredSize = [W, -1];

        var tabs = win.add("tabbedpanel");
        tabs.alignment = ["fill", "top"]; tabs.alignChildren = ["fill", "top"];
        function tab(title) {
            var t = tabs.add("tab", undefined, title);
            t.orientation = "column"; t.alignment = ["fill", "top"]; t.alignChildren = ["fill", "top"];
            t.spacing = 4; t.margins = [4, 28, 4, 4];
            return t;
        }

        // ---- Tab 1: World
        var tw = tab("World");
        var forces = section(tw, "Global Forces");
        numRow(forces, "gravityX", "Gravity X", "Horizontal gravity (px/s^2).");
        numRow(forces, "gravityY", "Gravity Y", "Vertical gravity (px/s^2). 980 is Earth.");
        numRow(forces, "airDrag", "Air Drag", "Air resistance 0-100%.");
        numRow(forces, "timeScale", "Time Scale", "Simulation speed multiplier.");

        var mat = section(tw, "Default Material");
        numRow(mat, "density", "Density", "Mass per area.");
        numRow(mat, "bounce", "Bounce", "Restitution 0-100%.");
        numRow(mat, "friction", "Friction", "Surface friction 0-100%.");

        var wallsSec = section(tw, "Comp Walls");
        checkPair(wallsSec, "wallTop", "Top Wall", "Collide with top edge.", "wallBottom", "Bottom Wall", "Collide with bottom edge.");
        checkPair(wallsSec, "wallLeft", "Left Wall", "Collide with left edge.", "wallRight", "Right Wall", "Collide with right edge.");

        var colSec = section(tw, "Simulation");
        checkPair(colSec, "collisions", "Collisions", "Bodies collide with each other.", "rotation", "Rotation", "Allow bodies to rotate.");
        checkPair(colSec, "inherit", "Inherit Vel.", "Start with layer's current velocity.", "autoSave", "Auto-Save", "Automatically save state & backup.");

        // ---- Tab 2: Bodies (7 Types + Per-Object + Null)
        var tb = tab("Bodies");
        var infoSec = section(tb, "Selection & Type (7 Types)");
        infoBox = infoSec.add("statictext", undefined, "Open a composition.");
        infoBox.alignment = ["fill", "top"]; infoBox.preferredSize = [-1, 20];
        menuRow(infoSec, "bodyType", "Body Type", "Dynamic, Static, Kinematic, Dormant, Aematic, Dead, or Sensor.");
        numRow(infoSec, "gravScale", "Grav Scale", "Per-body gravity multiplier.");
        numRow(infoSec, "colGroup", "Col. Group", "0 = collide all, 1-4 = collide with 0 or same group.");
        var bRow1 = buttonsRow(infoSec);
        var bApplyBody = actionButton(bRow1, "Apply to Selection", "Apply Body Type & per-object material to selected layers.");
        var bResetBody = actionButton(bRow1, "Reset to Dynamic", "Reset selected layers to default Dynamic.");
        fitHalves.push([bApplyBody, bResetBody]);

        var aemSec = section(tb, "Aematic Spring");
        numRow(aemSec, "aematicStiff", "Aem. Stiff", "How strongly Aematic bodies follow their keyframes.");
        numRow(aemSec, "aematicDamp", "Aem. Damp", "Aematic spring damping %.");

        var bodyListSec = section(tb, "Configured Bodies & Null");
        bodyList = bodyListSec.add("listbox", undefined, []);
        bodyList.alignment = ["fill", "top"]; bodyList.preferredSize = [-1, 56];
        var bCreateNull = actionButton(bodyListSec, "Create Null Anchor", "Create a Null Layer at comp center for joints/portals/grenades.");
        fitFull.push(bCreateNull);

        // ---- Tab 3: Joints (7 Types)
        var tj = tab("Joints");
        var jsec = section(tj, "New Joint (7 Types)");
        menuRow(jsec, "jointType", "Type", "Weld, Distance, Piston, Pivot, Spring, Wheel, or Blob.");
        numRow(jsec, "stiffness", "Stiffness", "Spring / Blob stiffness.");
        numRow(jsec, "jointDamp", "Damping", "Spring / Blob damping.");
        numRow(jsec, "motor", "Motor", "Wheel angular speed (deg/s) or Piston speed (px/s).");
        numRow(jsec, "pistonAxis", "Piston Axis", "Piston slide angle in degrees.");
        numRow(jsec, "pistonMin", "Piston Min", "Minimum slide distance (px).");
        numRow(jsec, "pistonMax", "Piston Max", "Maximum slide distance (px).");
        var bAddJoint = actionButton(jsec, "Add Joint", "Select 2+ layers (or 1 layer for World anchor).");
        fitFull.push(bAddJoint);

        var jListSec = section(tj, "Joints in Comp");
        jointList = jListSec.add("listbox", undefined, []);
        jointList.alignment = ["fill", "top"]; jointList.preferredSize = [-1, 56]; jointList.multiselect = true;
        var jRow = buttonsRow(jListSec);
        var bRemJoint = actionButton(jRow, "Remove", "Remove selected joints.");
        var bClrJoint = actionButton(jRow, "Clear All", "Remove all joints.");
        fitHalves.push([bRemJoint, bClrJoint]);

        // ---- Tab 4: FX (Waterlike, Grenade, Teleportation, Triggermatic)
        var tfx = tab("FX");
        var watSec = section(tfx, "Waterlike");
        checkRow(watSec, "waterOn", "Enable Water", "Buoyancy & drag below water level.");
        numRow(watSec, "waterLevel", "Level %", "Water surface from top.");
        numPair(watSec, "waterDensity", "Density", "waterDrag", "Drag %");

        var grSec = section(tfx, "Grenade");
        numPair(grSec, "grenadeTime", "Time (s)", "grenadeRadius", "Radius");
        numPair(grSec, "grenadeStrength", "Strength", "grenadeUpBias", "Up Bias");
        var grRow = buttonsRow(grSec);
        var bAddGrenade = actionButton(grRow, "Add Grenade", "Use selected layer/Null as emitter, or comp center.");
        var bRemGrenade = actionButton(grRow, "Remove", "Remove selected grenade.");
        fitHalves.push([bAddGrenade, bRemGrenade]);
        grenadeList = grSec.add("listbox", undefined, []); grenadeList.alignment = ["fill", "top"]; grenadeList.preferredSize = [-1, 30];

        var ptSec = section(tfx, "Teleportation");
        numPair(ptSec, "portalRadius", "Radius", "portalVelScale", "Vel Scale");
        var ptRow = buttonsRow(ptSec);
        var bAddPortal = actionButton(ptRow, "Add Portal", "Select 2 layers (Entry -> Exit).");
        var bRemPortal = actionButton(ptRow, "Remove", "Remove selected portal.");
        fitHalves.push([bAddPortal, bRemPortal]);
        portalList = ptSec.add("listbox", undefined, []); portalList.alignment = ["fill", "top"]; portalList.preferredSize = [-1, 30];

        var trSec = section(tfx, "Triggermatic");
        menuRow(trSec, "trigCond", "Condition", "When the trigger fires.");
        menuRow(trSec, "trigAct", "Action", "What happens when triggered.");
        numPair(trSec, "trigTime", "Time (s)", "trigThresh", "Speed");
        numPair(trSec, "trigImpX", "Imp X", "trigImpY", "Imp Y");
        var trRow = buttonsRow(trSec);
        var bAddTrig = actionButton(trRow, "Add Trigger", "Select 1 layer (Source) or 2 layers (Source, Target).");
        var bRemTrig = actionButton(trRow, "Remove", "Remove selected trigger.");
        fitHalves.push([bAddTrig, bRemTrig]);
        trigList = trSec.add("listbox", undefined, []); trigList.alignment = ["fill", "top"]; trigList.preferredSize = [-1, 30];

        // ---- Tab 5: Bake & Samples
        var tsb = tab("Bake");
        var smpSec = section(tsb, "Samples & Presets");
        menuRow(smpSec, "preset", "Preset", "World & material presets.");
        var bApplyPreset = actionButton(smpSec, "Apply World Preset", "Apply the selected physics preset.");
        fitFull.push(bApplyPreset);
        menuRow(smpSec, "sample", "Sample", "Built-in demo scenes.");
        var bBuildSample = actionButton(smpSec, "Build Sample Scene", "Create layers, joints & FX for the selected sample.");
        fitFull.push(bBuildSample);

        var bkSec = section(tsb, "Bake & Workflow");
        checkRow(bkSec, "useWorkArea", "Use Work Area", "Simulate work area instead of playhead to end.");
        menuRow(bkSec, "mode", "Mode", "Replace keyframes or Add on top of existing motion.");
        menuRow(bkSec, "quality", "Quality", "Substeps & solver accuracy.");
        menuRow(bkSec, "keyMode", "Keys", "Exact writes one key per frame; Reduce thins runs a line already covers; Fit Curves writes two keys with easies per run.");
        numRow(bkSec, "keyTolerance", "Tolerance", "Largest allowed drift when keys are thinned. px for Position, deg for Rotation. 0 disables thinning.");
        var wfRow = buttonsRow(bkSec);
        var bRestore = actionButton(wfRow, "Restore Backup", "Restore last auto-saved settings & comp data.");
        var bHelp = actionButton(wfRow, "Help", "Show GravityCraft quick guide.");
        fitHalves.push([bRestore, bHelp]);

        // ---- Bottom Action Bar
        statusBox = win.add("statictext", undefined, "Ready.");
        statusBox.alignment = ["fill", "top"]; statusBox.preferredSize = [-1, 24];
        var bRun = actionButton(win, "Simulate & Bake", "Run 2D physics simulation and bake keyframes.");
        bRun.preferredSize = [-1, 28]; fitFull.push(bRun);
        // Full-width buttons stacked under Simulate & Bake.
        var bClearKeys = actionButton(win, "Clear Keys", "Clear Position & Rotation keys on selected layers.");
        bClearKeys.preferredSize = [-1, 24]; fitFull.push(bClearKeys);
        var bRefresh = actionButton(win, "Refresh", "Reload selection and composition data.");
        bRefresh.preferredSize = [-1, 24]; fitFull.push(bRefresh);

        // ---- Event Handlers
        bApplyBody.onClick = function () {
            try {
                var comp = targetComp(), sel = selectedLayersOf(comp);
                if (!comp || !sel.length) { say("Select layers first."); return; }
                ensureCompData(comp);
                var bt = BODY_TYPES[st.bodyType - 1];
                for (var i = 0; i < sel.length; i++) {
                    setBodyCfg(sel[i].id, {
                        type: bt, density: st.density, bounce: st.bounce, friction: st.friction,
                        gravScale: st.gravScale, colGroup: st.colGroup, wakeThreshold: 12
                    });
                }
                saveCompData(); refreshLists();
                say("Set " + plural(sel.length, "layer", "layers") + " to " + bt + ".");
            } catch (e) { say("Error: " + e.message); }
        };

        bResetBody.onClick = function () {
            try {
                var comp = targetComp(), sel = selectedLayersOf(comp);
                if (!comp || !sel.length) { say("Select layers first."); return; }
                ensureCompData(comp);
                for (var i = 0; i < sel.length; i++) delete compData.bodies[String(sel[i].id)];
                saveCompData(); refreshLists();
                say("Reset " + plural(sel.length, "layer", "layers") + " to default Dynamic.");
            } catch (e) { say("Error: " + e.message); }
        };

        bCreateNull.onClick = function () {
            try {
                var comp = targetComp();
                if (!comp) { say("Open a composition."); return; }
                app.beginUndoGroup(NAME + ": Create Null");
                var N = comp.layers.addNull(1);
                N.name = "GravityCraft Null";
                N.property("ADBE Transform Group").property("ADBE Position").setValue([comp.width / 2, comp.height / 2]);
                app.endUndoGroup();
                refreshLists(); say("Created Null Anchor.");
            } catch (e) { say("Error: " + e.message); }
        };

        bAddJoint.onClick = function () {
            try {
                var comp = targetComp(), sel = selectedLayersOf(comp);
                if (!comp || !sel.length) { say("Select 1 or 2+ layers."); return; }
                ensureCompData(comp);
                var jtype = JOINT_TYPES[st.jointType - 1], t = comp.time, added = 0;
                if (jtype === "blob" && sel.length >= 3) {
                    for (var i = 0; i < sel.length; i++) {
                        for (var k = i + 1; k < sel.length; k++) {
                            var p1 = readBodyPose(sel[i], t), p2 = readBodyPose(sel[k], t);
                            if (!p1 || !p2) continue;
                            compData.joints.push({
                                id: Date.now() + added, type: "blob", a: sel[i].id, b: sel[k].id,
                                la: [0, 0], lb: [0, 0], rest: dist2(p1.x, p1.y, p2.x, p2.y),
                                stiffness: st.stiffness, damping: st.jointDamp / 100, motor: 0,
                                relAngle: angleDiff(p1.a, p2.a), axisAngle: 0, minLimit: -120, maxLimit: 120
                            });
                            added++;
                        }
                    }
                } else {
                    var A = sel[0], B = sel.length > 1 ? sel[1] : null;
                    var pA = readBodyPose(A, t), pB = B ? readBodyPose(B, t) : null;
                    if (!pA || (B && !pB)) { say("Cannot read layer pose."); return; }
                    var ax = pB ? (pA.x + pB.x) / 2 : pA.x, ay = pB ? (pA.y + pB.y) / 2 : pA.y;
                    var la = [nlRotX(ax - pA.x, ay - pA.y, -pA.a), nlRotY(ax - pA.x, ay - pA.y, -pA.a)];
                    var lb = B ? [nlRotX(ax - pB.x, ay - pB.y, -pB.a), nlRotY(ax - pB.x, ay - pB.y, -pB.a)] : [ax, ay];
                    var rest = (jtype === "distance" || jtype === "spring" || jtype === "blob") ? (B ? dist2(pA.x, pA.y, pB.x, pB.y) : 0) : 0;
                    if (jtype === "distance" || jtype === "spring" || jtype === "blob") { la = [0, 0]; lb = B ? [0, 0] : [pA.x, pA.y]; }
                    var motor = jtype === "wheel" ? st.motor * Math.PI / 180 : (jtype === "piston" ? st.motor : 0);
                    compData.joints.push({
                        id: Date.now(), type: jtype, a: A.id, b: B ? B.id : null, la: la, lb: lb,
                        rest: rest, stiffness: st.stiffness, damping: st.jointDamp / 100, motor: motor,
                        relAngle: angleDiff(pA.a, B ? pB.a : 0), axisAngle: st.pistonAxis,
                        minLimit: st.pistonMin, maxLimit: st.pistonMax
                    });
                    added = 1;
                }
                saveCompData(); refreshLists();
                say("Added " + plural(added, jtype + " joint", jtype + " joints") + ".");
            } catch (e) { say("Error: " + e.message); }
        };

        bRemJoint.onClick = function () {
            try {
                var comp = targetComp(); if (!comp || !jointList.selection) return;
                ensureCompData(comp);
                var rm = {}, i;
                var selItems = jointList.selection instanceof Array ? jointList.selection : [jointList.selection];
                for (i = 0; i < selItems.length; i++) rm[jointIds[selItems[i].index]] = true;
                var keep = [];
                for (i = 0; i < compData.joints.length; i++) if (!rm[compData.joints[i].id]) keep.push(compData.joints[i]);
                compData.joints = keep; saveCompData(); refreshLists();
                say("Removed selected joint(s).");
            } catch (e) { say("Error: " + e.message); }
        };

        bClrJoint.onClick = function () {
            try {
                var comp = targetComp(); if (!comp) return;
                ensureCompData(comp); compData.joints = []; saveCompData(); refreshLists();
                say("Cleared all joints.");
            } catch (e) { say("Error: " + e.message); }
        };

        bAddGrenade.onClick = function () {
            try {
                var comp = targetComp(), sel = selectedLayersOf(comp);
                if (!comp) { say("Open a composition."); return; }
                ensureCompData(comp);
                var L = sel.length ? sel[0] : null;
                var p = L ? readBodyPose(L, comp.time) : null;
                compData.grenades.push({
                    id: Date.now(), name: L ? L.name : "Grenade " + (compData.grenades.length + 1),
                    layerId: L ? L.id : null, x: p ? p.x : comp.width / 2, y: p ? p.y : comp.height / 2,
                    time: st.grenadeTime, radius: st.grenadeRadius, strength: st.grenadeStrength, upBias: st.grenadeUpBias
                });
                saveCompData(); refreshLists(); say("Added Grenade.");
            } catch (e) { say("Error: " + e.message); }
        };

        bRemGrenade.onClick = function () {
            try {
                var comp = targetComp(); if (!comp || !grenadeList.selection) return;
                ensureCompData(comp);
                compData.grenades.splice(grenadeList.selection.index, 1);
                saveCompData(); refreshLists(); say("Removed Grenade.");
            } catch (e) { say("Error: " + e.message); }
        };

        bAddPortal.onClick = function () {
            try {
                var comp = targetComp(), sel = selectedLayersOf(comp);
                if (!comp || sel.length < 2) { say("Select 2 layers (Entry, Exit)."); return; }
                ensureCompData(comp);
                var p1 = readBodyPose(sel[0], comp.time), p2 = readBodyPose(sel[1], comp.time);
                compData.portals.push({
                    id: Date.now(), name: "Portal " + (compData.portals.length + 1),
                    inLayerId: sel[0].id, outLayerId: sel[1].id,
                    inX: p1 ? p1.x : 0, inY: p1 ? p1.y : 0, outX: p2 ? p2.x : 0, outY: p2 ? p2.y : 0,
                    radius: st.portalRadius, velScale: st.portalVelScale, cooldown: 15
                });
                saveCompData(); refreshLists(); say("Added Portal.");
            } catch (e) { say("Error: " + e.message); }
        };

        bRemPortal.onClick = function () {
            try {
                var comp = targetComp(); if (!comp || !portalList.selection) return;
                ensureCompData(comp);
                compData.portals.splice(portalList.selection.index, 1);
                saveCompData(); refreshLists(); say("Removed Portal.");
            } catch (e) { say("Error: " + e.message); }
        };

        bAddTrig.onClick = function () {
            try {
                var comp = targetComp(), sel = selectedLayersOf(comp);
                if (!comp) { say("Open a composition."); return; }
                ensureCompData(comp);
                var cond = TRIG_CONDS[st.trigCond - 1], act = TRIG_ACTS[st.trigAct - 1];
                compData.triggers.push({
                    id: Date.now(), name: cond + " -> " + act, cond: cond,
                    sourceId: sel.length > 0 ? sel[0].id : null,
                    targetId: sel.length > 1 ? sel[1].id : null,
                    time: st.trigTime, threshold: st.trigThresh, action: act,
                    ix: st.trigImpX, iy: st.trigImpY
                });
                saveCompData(); refreshLists(); say("Added Trigger.");
            } catch (e) { say("Error: " + e.message); }
        };

        bRemTrig.onClick = function () {
            try {
                var comp = targetComp(); if (!comp || !trigList.selection) return;
                ensureCompData(comp);
                compData.triggers.splice(trigList.selection.index, 1);
                saveCompData(); refreshLists(); say("Removed Trigger.");
            } catch (e) { say("Error: " + e.message); }
        };

        bApplyPreset.onClick = function () {
            var p = PRESETS[st.preset - 1];
            if (!p) return;
            for (var k in p.vals) if (p.vals.hasOwnProperty(k)) { st[k] = p.vals[k]; if (ui[k]) ui[k].set(st[k]); }
            saveState(); updateEnabled(); say("Applied preset: " + p.name);
        };

        bBuildSample.onClick = function () {
            try {
                var comp = targetComp();
                if (!comp) { comp = app.project.items.addComp("GravityCraft Sample", 1280, 720, 1, 5, 25); }
                var smp = SAMPLES[st.sample - 1];
                var n = buildSampleScene(comp, smp.id);
                for (var k in ui) if (ui.hasOwnProperty(k) && st[k] !== undefined) ui[k].set(st[k]);
                updateEnabled(); refreshLists();
                say("Built '" + smp.name + "' (" + n + " layers). Press Simulate & Bake!");
            } catch (e) { say("Error: " + e.message); }
        };

        bRestore.onClick = function () {
            try {
                if (!app.settings.haveSetting(SECTION, "backup")) { say("No backup found."); return; }
                var bk = JSON.parse(app.settings.getSetting(SECTION, "backup"));
                if (bk && bk.state) {
                    st = sanitize(bk.state);
                    for (var k in ui) if (ui.hasOwnProperty(k) && st[k] !== undefined) ui[k].set(st[k]);
                    updateEnabled();
                }
                var comp = targetComp();
                if (comp && bk && bk.compData) { compData = normalizeCompData(bk.compData); compDataComp = comp; compDataId = comp.id; saveCompData(); }
                refreshLists(); say("Restored Auto-Save backup.");
            } catch (e) { say("Restore failed: " + e.message); }
        };

        bHelp.onClick = function () {
            if (helpWin) { try { helpWin.show(); return; } catch (e) {} }
            helpWin = new Window("palette", NAME + " Help");
            helpWin.add("statictext", undefined, "GravityCraft 1.0 - 2D Physics Engine\n- 7 Body Types: Dynamic, Static, Kinematic, Dormant, Aematic, Dead, Sensor\n- 7 Joints: Weld, Distance, Piston, Pivot, Spring, Wheel, Blob\n- FX: Waterlike, Comp Walls, Grenade, Teleportation, Triggermatic\n- Workflow: Null Anchors, Auto-Save, Samples Browser, Keyframe Baking", { multiline: true });
            helpWin.show();
        };

        bRun.onClick = function () {
            try {
                var comp = targetComp(), sel = selectedLayersOf(comp);
                if (!comp) { say("Open a composition."); return; }
                if (!sel.length) { say("Select layers to simulate."); return; }
                var r = simulate(comp, sel);
                var msg = "Baked " + r.bodies + " bodies, " + r.frames + " frames, " + r.keys + " keys.";
                if (r.exact > r.keys) {
                    var pct = r.exact > 0 ? Math.round((1 - r.keys / r.exact) * 100) : 0;
                    msg += " Thinned from " + r.exact + " (" + pct + "% fewer, tolerance " + r.tol + ").";
                }
                if (r.failed && r.failed.length) msg += " Failed: " + r.failed.join(", ");
                if (r.skipped && r.skipped.length) msg += " Skipped: " + r.skipped.join(", ");
                say(msg);
            } catch (e) { say("Error: " + (e && e.message ? e.message : e)); }
        };

        bClearKeys.onClick = function () {
            try {
                var comp = targetComp(), sel = selectedLayersOf(comp);
                if (!comp || !sel.length) { say("Select layers."); return; }
                var cleared = 0;
                app.beginUndoGroup(NAME + ": Clear Keys");
                for (var i = 0; i < sel.length; i++) {
                    var props = bodyProps(sel[i]);
                    for (var p = 0; p < props.pos.length; p++) cleared += clearKeysInRange(props.pos[p], -1e9, 1e9);
                    if (props.rot) cleared += clearKeysInRange(props.rot, -1e9, 1e9);
                }
                app.endUndoGroup();
                say("Cleared " + cleared + " keys.");
            } catch (e) { say("Error: " + e.message); }
        };

        bRefresh.onClick = function () {
            compData = null; compDataId = -1; compDataComp = null; compDataRaw = null;
            refreshLists(); say("Refreshed.");
        };

        function fit() {
            try {
                win.layout.layout(true);
                var wb = win.bounds.width || W, inner = wb - (docked ? 6 : 20) - 8 - 16;
                var sw = Math.max(60, inner - LBL - ED - 2 * GAP), dw = Math.max(60, inner - LBL - GAP), half = Math.max(60, (inner - GAP) / 2), i;
                for (i = 0; i < fitSliders.length; i++) fitSliders[i].preferredSize = [sw, -1];
                for (i = 0; i < fitMenus.length; i++) fitMenus[i].preferredSize = [dw, -1];
                for (i = 0; i < fitHalves.length; i++) { fitHalves[i][0].preferredSize = [half, -1]; fitHalves[i][1].preferredSize = [half, -1]; }
                for (i = 0; i < fitFull.length; i++) {
                    if (fitFull[i].preferredSize.height < 0) fitFull[i].preferredSize = [inner, -1];
                    else fitFull[i].preferredSize = [inner, fitFull[i].preferredSize.height];
                }
                win.layout.layout(true);
            } catch (e) {}
        }
        tabs.onChange = function () { fit(); };
        win.onResizing = win.onResize = function () { try { this.layout.resize(); } catch (e) {} fit(); };

        updateEnabled();
        refreshLists();
        fit();
        if (!docked) { win.center(); win.show(); fit(); }
    }

    if (typeof NL_TEST !== "undefined" && NL_TEST) {
        runSelfTest();
        return;
    }
    buildUI();
})(this);
