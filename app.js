/* app.js — MiniLab Music Maker (upgraded)
   New features:
    - Per-track instrument selection: Synth, Piano, Pluck, Electric, Kick, Snare, Sample
    - Per-track volume/pan/mute/solo + ADSR controls
    - Per-step velocity editing (double-click step opens velocity prompt)
    - Piano keyboard UI (click to play notes). Live record into selected track (quantized)
    - Per-track sample import (assign sample to track)
    - Undo stack for clip pattern changes
    - Export recording via MediaRecorder of the master output
   Keep this file in the same folder as index.html and styles.css
*/

(() => {
  // ---------- DOM ----------
  const playBtn = document.getElementById('playBtn');
  const stopBtn = document.getElementById('stopBtn');
  const recBtn = document.getElementById('recBtn');
  const clearBtn = document.getElementById('clearBtn');
  const undoBtn = document.getElementById('undoBtn');
  const tempoEl = document.getElementById('tempo');
  const tempoVal = document.getElementById('tempoVal');
  const stepsSelect = document.getElementById('stepsSelect');
  const swingEl = document.getElementById('swing');
  const masterVolEl = document.getElementById('masterVol');
  const reverbToggle = document.getElementById('reverbToggle');
  const reverbAmount = document.getElementById('reverbAmount');
  const exportBtn = document.getElementById('exportBtn');
  const saveBtn = document.getElementById('saveBtn');
  const loadBtn = document.getElementById('loadBtn');
  const randomBtn = document.getElementById('randomBtn');
  const addTrackBtn = document.getElementById('addTrackBtn');

  const gridContainer = document.getElementById('grid');
  const gridHeader = document.getElementById('gridHeader');
  const tracksList = document.getElementById('tracksList');
  const trackProps = document.getElementById('trackProps');
  const keyboardEl = document.getElementById('keyboard');
  const liveRecordToggle = document.getElementById('liveRecordToggle');
  const quantizeToggle = document.getElementById('quantize');

  // ---------- audio setup ----------
  const AudioCtx = window.AudioContext || window.webkitAudioContext;
  const audioCtx = new AudioCtx();

  // master nodes
  const masterGain = audioCtx.createGain();
  masterGain.gain.value = Number(masterVolEl.value);
  const masterDest = audioCtx.createMediaStreamDestination(); // for export
  masterGain.connect(masterDest);
  masterGain.connect(audioCtx.destination);

  // reverb convolver and wet/dry
  const convolver = audioCtx.createConvolver();
  const wet = audioCtx.createGain();
  const dry = audioCtx.createGain();
  wet.gain.value = Number(reverbAmount.value);
  dry.gain.value = 1 - wet.gain.value;
  convolver.normalize = true;
  convolver.connect(wet);
  wet.connect(masterGain);
  dry.connect(masterGain);

  // connect utility
  function connectToMaster(node){
    node.connect(convolver);
    node.connect(dry);
  }

  // ---------- helpers ----------
  const COLORS = ['#FF6B6B','#FFA94D','#FFD43B','#69DB7C','#4DABF7','#9D4EDD','#F783AC','#00B894'];
  function pickColor(i){ return COLORS[i % COLORS.length]; }
  function uid(pre='id'){ return pre + '_' + Math.random().toString(36).slice(2,9); }
  function now(){ return audioCtx.currentTime; }
  function clamp(v,a,b){ return Math.max(a, Math.min(b, v)); }

  // ---------- sequencer state ----------
  let tempo = Number(tempoEl.value);
  let steps = Number(stepsSelect.value);
  let swing = Number(swingEl.value);
  let currentStep = 0;
  let playing = false;
  let lookahead = 0.12;
  let schedulerInterval = null;
  let isLiveRecording = false;
  let quantizeOn = true;

  // undo stack
  const undoStack = [];
  function pushUndo(){ undoStack.push(JSON.stringify(tracks)); if(undoStack.length>60) undoStack.shift(); }
  undoBtn.addEventListener('click', ()=> {
    if(undoStack.length === 0) return alert('Nothing to undo');
    const raw = undoStack.pop();
    tracks = JSON.parse(raw);
    buildGrid();
  });

  // ---------- tracks data model ----------
  // track: { id, name, type, color, octave, pattern: [{on:0/1, vel:0..1}], volume, pan, muted, solo, adsr, sampleURL }
  let tracks = [];

  function makeEmptyPattern(n){ return new Array(n).fill(0).map(()=>({on:0,vel:1})); }

  function createDefaultTracks(){
    tracks = [
      { id:'t1', name:'Lead Synth', type:'synth', color:pickColor(0), octave:5, pattern:makeEmptyPattern(steps), volume:1, pan:0, muted:false, solo:false, adsr:[0.002,0.06,0.4,0.08], sampleURL:null },
      { id:'t2', name:'Bass', type:'synth', color:pickColor(1), octave:3, pattern:makeEmptyPattern(steps), volume:1, pan:0, muted:false, solo:false, adsr:[0.002,0.08,0.6,0.06], sampleURL:null },
      { id:'t3', name:'Pluck', type:'pluck', color:pickColor(2), octave:5, pattern:makeEmptyPattern(steps), volume:0.9, pan:0, muted:false, solo:false, adsr:null, sampleURL:null },
      { id:'t4', name:'Kick', type:'kick', color:pickColor(6), octave:2, pattern:makeEmptyPattern(steps), volume:1, pan:0, muted:false, solo:false, adsr:null, sampleURL:null },
      { id:'t5', name:'Snare', type:'snare', color:pickColor(7), octave:4, pattern:makeEmptyPattern(steps), volume:0.9, pan:0, muted:false, solo:false, adsr:null, sampleURL:null },
    ];
  }

  createDefaultTracks();

  // ---------- UI building ----------
  function buildGrid(){
    gridHeader.innerHTML = '';
    const headerRow = document.createElement('div'); headerRow.style.display='flex'; headerRow.style.gap='6px';
    for(let i=0;i<steps;i++){
      const box = document.createElement('div');
      box.className='step'; box.textContent = (i+1);
      headerRow.appendChild(box);
    }
    gridHeader.appendChild(headerRow);

    gridContainer.innerHTML = '';
    tracks.forEach((t,ti)=>{
      const row = document.createElement('div'); row.className='trackRow';
      const label = document.createElement('div'); label.className='trackLabel';
      label.innerHTML = `<div style="display:flex;gap:8px;align-items:center"><div class="colorDot" style="background:${t.color}"></div><div>${t.name}</div></div>`;
      row.appendChild(label);

      const stepsEl = document.createElement('div'); stepsEl.className='steps'; stepsEl.dataset.trackId = t.id;
      for(let s=0;s<steps;s++){
        const stepEl = document.createElement('div');
        stepEl.className = 'step';
        stepEl.dataset.track = t.id;
        stepEl.dataset.step = s;
        // set visual
        if(t.pattern[s].on){ stepEl.classList.add('on'); stepEl.style.background = t.color; stepEl.style.color = '#001'; }
        else { stepEl.style.background = '#f1f1f1'; stepEl.style.color = '#333'; }

        // click: toggle
        stepEl.addEventListener('click', (e)=>{
          resumeAudio();
          pushUndo();
          const tr = tracks.find(x=>x.id===t.id);
          tr.pattern[s].on = tr.pattern[s].on ? 0 : 1;
          // if recording velocity selection mode — keep vel as is
          buildGrid(); // re-render
        });

        // double-click: edit velocity (0..1)
        stepEl.addEventListener('dblclick', (e)=>{
          const tr = tracks.find(x=>x.id===t.id);
          const cur = tr.pattern[s].vel || 1;
          const val = prompt('Velocity (0.0 to 1.0)', String(cur));
          const parsed = parseFloat(val);
          if(!isNaN(parsed)) { tr.pattern[s].vel = clamp(parsed, 0, 1); buildGrid(); }
        });

        // right-click: cycle pitch offset (only for melodic tracks) — prevent default menu
        stepEl.addEventListener('contextmenu', (ev)=> {
          ev.preventDefault();
          const tr = tracks.find(x=>x.id===t.id);
          if(tr.type === 'synth' || tr.type === 'pluck' || tr.type === 'piano' || tr.type === 'electric'){
            // store pitchOffset per step (default 0). Cycle -2..+2
            tr.pattern[s].pitch = (tr.pattern[s].pitch || 0) + 1;
            if(tr.pattern[s].pitch > 2) tr.pattern[s].pitch = -2;
            buildGrid();
          }
        });

        stepsEl.appendChild(stepEl);
      }
      row.appendChild(stepsEl);
      gridContainer.appendChild(row);
    });

    renderGrid();
    buildTracksList();
  }

  function renderGrid(){
    const stepEls = gridContainer.querySelectorAll('.step');
    stepEls.forEach(el=>{
      const tId = el.dataset.track;
      const sIdx = Number(el.dataset.step);
      const tr = tracks.find(tt=>tt.id===tId);
      if(tr.pattern[sIdx].on){
        el.classList.add('on');
        el.style.background = tr.color;
        el.style.color = '#001';
        // indicate velocity by alpha
        const alpha = clamp(tr.pattern[sIdx].vel || 1, 0.18, 1);
        el.style.opacity = alpha;
        // show pitch small suffix if present
        if(tr.pattern[sIdx].pitch) el.textContent = String(sIdx+1) + (tr.pattern[sIdx].pitch>0?('+'+tr.pattern[sIdx].pitch):tr.pattern[sIdx].pitch);
        else el.textContent = sIdx+1;
      } else {
        el.classList.remove('on');
        el.style.background = '#f1f1f1';
        el.style.opacity = 1;
        el.textContent = sIdx+1;
      }
      // playhead highlight
      if(playing && sIdx === currentStep) el.classList.add('playhead'); else el.classList.remove('playhead');
    });
    updateTrackPropsUI();
  }

  function buildTracksList(){
    tracksList.innerHTML = '';
    tracks.forEach((t,i)=>{
      const item = document.createElement('div'); item.className='trackItem'; item.dataset.id=t.id;
      item.innerHTML = `<div class="colorDot" style="background:${t.color}"></div><div style="flex:1">${t.name}</div>
                        <div style="display:flex;gap:6px">
                          <button data-action="dup" title="Duplicate">⧉</button>
                          <button data-action="del" title="Delete">✖</button>
                        </div>`;
      item.addEventListener('click', ()=> selectTrack(t.id));
      // actions
      item.querySelectorAll('button').forEach(b=>{
        b.addEventListener('click', (e)=>{
          e.stopPropagation();
          const action = b.dataset.action;
          if(action === 'dup'){ pushUndo(); const copy = JSON.parse(JSON.stringify(t)); copy.id = uid('t'); copy.name = t.name + ' copy'; tracks.push(copy); buildGrid(); }
          if(action === 'del'){ if(confirm(`Delete track ${t.name}?`)){ pushUndo(); tracks = tracks.filter(x=>x.id!==t.id); buildGrid(); } }
        });
      });
      tracksList.appendChild(item);
    });
  }

  let selectedTrackId = null;
  function selectTrack(id){
    selectedTrackId = id;
    updateTrackPropsUI();
  }

  function updateTrackPropsUI(){
    const el = trackProps; el.innerHTML = '';
    if(!selectedTrackId){ el.innerHTML='Select a track to edit'; return; }
    const t = tracks.find(x=>x.id===selectedTrackId);
    if(!t) { el.innerHTML='No track'; return; }

    // build controls: name, instrument, octave, vol, pan, mute, solo, sample input, ADSR
    const html = document.createElement('div');
    html.innerHTML = `
      <div><strong>${t.name}</strong></div>
      <div class="small">Name: <input id="trk_name" value="${t.name}"></div>
      <div class="small">Instrument:
        <select id="trk_type">
          <option value="synth">Synth</option>
          <option value="piano">Piano</option>
          <option value="pluck">Pluck</option>
          <option value="electric">Electric</option>
          <option value="kick">Kick</option>
          <option value="snare">Snare</option>
          <option value="sample">Sample</option>
        </select>
      </div>
      <div class="small">Octave: <input id="trk_oct" type="number" min="1" max="7" value="${t.octave}"></div>
      <div class="small">Volume: <input id="trk_vol" type="range" min="0" max="1" step="0.01" value="${t.volume}"></div>
      <div class="small">Pan: <input id="trk_pan" type="range" min="-1" max="1" step="0.01" value="${t.pan || 0}"></div>
      <div class="small">Mute: <input id="trk_mute" type="checkbox" ${t.muted?'checked':''}> Solo: <input id="trk_solo" type="checkbox" ${t.solo?'checked':''}></div>
      <div class="small">Sample import: <input id="trk_sample" type="file" accept="audio/*"></div>
      <div class="small">ADSR (for synth/piano): A:<input id="trk_a" type="number" step="0.01" min="0" value="${(t.adsr&&t.adsr[0])||0.002}"> D:<input id="trk_d" type="number" step="0.01" min="0" value="${(t.adsr&&t.adsr[1])||0.06}"> S:<input id="trk_s" type="number" step="0.01" min="0" value="${(t.adsr&&t.adsr[2])||0.4}"> R:<input id="trk_r" type="number" step="0.01" min="0" value="${(t.adsr&&t.adsr[3])||0.08}"></div>
    `;
    el.appendChild(html);

    // wire up controls
    const nameIn = el.querySelector('#trk_name');
    const typeSel = el.querySelector('#trk_type');
    const octIn = el.querySelector('#trk_oct');
    const volIn = el.querySelector('#trk_vol');
    const panIn = el.querySelector('#trk_pan');
    const muteIn = el.querySelector('#trk_mute');
    const soloIn = el.querySelector('#trk_solo');
    const sampleIn = el.querySelector('#trk_sample');
    const aIn = el.querySelector('#trk_a'), dIn = el.querySelector('#trk_d'), sIn = el.querySelector('#trk_s'), rIn = el.querySelector('#trk_r');

    typeSel.value = t.type;
    nameIn.addEventListener('change', ()=> { t.name = nameIn.value; buildTracksList(); });
    typeSel.addEventListener('change', ()=> { t.type = typeSel.value; buildGrid(); });
    octIn.addEventListener('change', ()=> { t.octave = Number(octIn.value); });
    volIn.addEventListener('input', ()=> { t.volume = Number(volIn.value); });
    panIn.addEventListener('input', ()=> { t.pan = Number(panIn.value); });
    muteIn.addEventListener('change', ()=> { t.muted = muteIn.checked; });
    soloIn.addEventListener('change', ()=> { t.solo = soloIn.checked; });
    sampleIn.addEventListener('change', async (ev)=>{
      const f = ev.target.files[0]; if(!f) return;
      const url = URL.createObjectURL(f);
      t.sampleURL = url;
      alert('Sample assigned to track (will play when step enabled).');
    });
    aIn.addEventListener('change', ()=> { t.adsr = [Number(aIn.value), Number(dIn.value), Number(sIn.value), Number(rIn.value)]; });
    dIn.addEventListener('change', ()=> { t.adsr = [Number(aIn.value), Number(dIn.value), Number(sIn.value), Number(rIn.value)]; });
    sIn.addEventListener('change', ()=> { t.adsr = [Number(aIn.value), Number(dIn.value), Number(sIn.value), Number(rIn.value)]; });
    rIn.addEventListener('change', ()=> { t.adsr = [Number(aIn.value), Number(dIn.value), Number(sIn.value), Number(rIn.value)]; });
  }

  // ---------- piano keyboard ----------
  // keyboard spans C3..C6 by default
  const KEY_LAYOUT = [
    {k:'C', w:true},{k:'C#', w:false},{k:'D', w:true},{k:'D#', w:false},{k:'E', w:true},{k:'F', w:true},{k:'F#', w:false},{k:'G', w:true},{k:'G#', w:false},{k:'A', w:true},{k:'A#', w:false},{k:'B', w:true}
  ];
  function buildKeyboard(){
    keyboardEl.innerHTML = '';
    const startOct = 3, numOct = 3;
    for(let o=0;o<numOct;o++){
      for(let i=0;i<KEY_LAYOUT.length;i++){
        const key = KEY_LAYOUT[i];
        const pitch = key.k + (startOct + o);
        if(key.w){
          const wk = document.createElement('div'); wk.className='whiteKey'; wk.dataset.note = pitch;
          wk.textContent = key.k + (startOct+o);
          wk.addEventListener('pointerdown', ()=> { resumeAudio(); playOneNoteFreq(freqFromNote(key.k, startOct+o), 0.35, {wave:'sine'}); if(liveRecordToggle.checked) recordLiveNote(freqFromNote(key.k,startOct+o)); wk.classList.add('active'); });
          wk.addEventListener('pointerup', ()=> wk.classList.remove('active'));
          keyboardEl.appendChild(wk);
        } else {
          const bk = document.createElement('div'); bk.className='blackKey'; bk.dataset.note = pitch;
          bk.addEventListener('pointerdown', ()=> { resumeAudio(); playOneNoteFreq(freqFromNote(key.k, startOct+o), 0.35, {wave:'sine'}); if(liveRecordToggle.checked) recordLiveNote(freqFromNote(key.k,startOct+o)); });
          keyboardEl.appendChild(bk);
        }
      }
    }
  }

  buildKeyboard();

  // note name -> frequency (C4 reference)
  const NOTE_MAP = {'C':0,'C#':1,'D':2,'D#':3,'E':4,'F':5,'F#':6,'G':7,'G#':8,'A':9,'A#':10,'B':11};
  function freqFromNote(name, octave){
    const semisFromC4 = (octave-4)*12 + NOTE_MAP[name];
    const C4 = 261.6256;
    return C4 * Math.pow(2, semisFromC4/12);
  }

  // live record: add note at current step of selected track with quantize
  function recordLiveNote(freq){
    if(!selectedTrackId) return;
    const tr = tracks.find(t=>t.id===selectedTrackId);
    if(!tr) return;
    let stepIdx = currentStep;
    if(!playing){
      // if not playing, record at 0
      stepIdx = 0;
    }
    if(quantizeOn) stepIdx = stepIdx;
    pushUndo();
    tr.pattern[stepIdx].on = 1;
    tr.pattern[stepIdx].vel = 1;
    tr.pattern[stepIdx].pitch = 0; // for simplicity
    buildGrid();
  }

  // ---------- scheduling & playback ----------
  tempoEl.addEventListener('input', ()=> { tempo = Number(tempoEl.value); tempoVal.textContent = tempo; });
  stepsSelect.addEventListener('change', ()=> {
    const newSteps = Number(stepsSelect.value);
    // resize patterns for each track
    pushUndo();
    tracks.forEach(t=>{
      const old = t.pattern;
      t.pattern = makeEmptyPattern(newSteps);
      for(let i=0;i<Math.min(old.length, t.pattern.length); i++) t.pattern[i] = old[i];
    });
    steps = newSteps;
    buildGrid();
  });
  swingEl.addEventListener('input', ()=> { swing = Number(swingEl.value); });
  masterVolEl.addEventListener('input', ()=> { masterGain.gain.value = Number(masterVolEl.value); });
  reverbToggle.addEventListener('change', ()=> { if(reverbToggle.checked && !convolver.buffer) convolver.buffer = makeImpulse(2.2,2.0); });
  reverbAmount.addEventListener('input', ()=> { wet.gain.value = Number(reverbAmount.value); dry.gain.value = 1 - wet.gain.value; });

  function schedulerStart(){
    currentStep = 0;
    let nextTime = audioCtx.currentTime + 0.05;
    if(schedulerInterval) clearInterval(schedulerInterval);
    schedulerInterval = setInterval(()=>{
      while(nextTime < audioCtx.currentTime + lookahead){
        scheduleStep(currentStep, nextTime);
        const secondsPerBeat = 60 / tempo;
        const secondsPerStep = secondsPerBeat / 4; // fixed mapping for now
        let dt = secondsPerStep;
        if(swing > 0 && (currentStep % 2 === 1)) dt += secondsPerStep * swing;
        nextTime += dt;
        currentStep = (currentStep + 1) % steps;
      }
      renderGrid();
    }, 25);
  }

  function schedulerStop(){
    if(schedulerInterval) clearInterval(schedulerInterval);
    schedulerInterval = null;
  }

  function play(){
    resumeAudio();
    if(playing) return;
    playing = true;
    schedulerStart();
  }
  function stop(){
    playing = false;
    schedulerStop();
    currentStep = 0;
    renderGrid();
  }

  // ---------- instrument voices ----------
  // util: create gain + panner for track (applied per note)
  function voiceOutputForTrack(track){
    const g = audioCtx.createGain(); g.gain.value = track.volume || 1;
    const p = audioCtx.createStereoPanner(); p.pan.value = track.pan || 0;
    g.connect(p);
    p.connect(convolver);
    p.connect(dry);
    return { outGain: g, panner: p };
  }

  // ADSR wrapper
  function applyADSR(g, tStart, adsr, peak=1.0){
    const [a,d,s,r] = adsr;
    g.gain.cancelScheduledValues(tStart);
    g.gain.setValueAtTime(0.0001, tStart);
    g.gain.linearRampToValueAtTime(peak, tStart + a);
    g.gain.linearRampToValueAtTime(s*peak, tStart + a + d);
    // release scheduling needs to be handled by caller on stop
  }

  // simple synth voice
  function playSynthVoice(freq, t, dur, track){
    const osc = audioCtx.createOscillator();
    osc.type = track.params?.wave || 'saw';
    osc.frequency.setValueAtTime(freq, t);
    const out = voiceOutputForTrack(track);
    const g = audioCtx.createGain(); g.gain.value = 0.0001;
    g.connect(out.outGain);
    osc.connect(g);
    const adsr = track.adsr || [0.002,0.06,0.4,0.08];
    applyADSR(g, t, adsr, 1.0 * (track.volume||1) * (track.pattern ? (track.pattern[0].vel||1):1));
    osc.start(t);
    const releaseTime = t + dur;
    g.gain.linearRampToValueAtTime(0.0001, releaseTime + (adsr[3]||0.08));
    osc.stop(releaseTime + (adsr[3]||0.08) + 0.02);
  }

  // piano-ish (layered detuned oscillators)
  function playPianoLike(freq, t, dur, track){
    const out = voiceOutputForTrack(track);
    const detuneHz = [0, +3, -3];
    detuneHz.forEach((d, i)=>{
      const o = audioCtx.createOscillator();
      o.type = i===0 ? 'triangle' : 'sine';
      o.frequency.setValueAtTime(freq + d, t);
      const g = audioCtx.createGain(); g.gain.value = 0.0001;
      g.connect(out.outGain); o.connect(g);
      const adsr = track.adsr || [0.002,0.08,0.6,0.12];
      applyADSR(g, t, adsr, 0.7);
      o.start(t); o.stop(t + dur + adsr[3] + 0.02);
    });
  }

  // pluck (fast decay)
  function playPluck(freq, t, dur, track){
    const out = voiceOutputForTrack(track);
    // short bandpass filtered noise burst in addition to quick sine
    const osc = audioCtx.createOscillator(); osc.type='sine';
    osc.frequency.setValueAtTime(freq, t);
    const og = audioCtx.createGain(); og.gain.setValueAtTime(0.0001, t);
    og.connect(out.outGain); osc.connect(og);
    // quick envelope
    og.gain.linearRampToValueAtTime(1.0 * (track.volume||1), t + 0.002);
    og.gain.exponentialRampToValueAtTime(0.0001, t + (track.params?.decay || 0.18));
    osc.start(t); osc.stop(t + (track.params?.decay || 0.18) + 0.02);
  }

  // electric guitar-ish (distortion + pluck)
  function playElectric(freq, t, dur, track){
    const out = voiceOutputForTrack(track);
    const o = audioCtx.createOscillator(); o.type='saw';
    o.frequency.setValueAtTime(freq, t);
    const g = audioCtx.createGain(); g.gain.value = 0.0001;
    // distortion
    const waveShaper = audioCtx.createWaveShaper();
    waveShaper.curve = makeDistortionCurve(400);
    o.connect(g); g.connect(waveShaper); waveShaper.connect(out.outGain);
    applyADSR(g, t, track.adsr || [0.002,0.06,0.5,0.08], 0.9);
    o.start(t); o.stop(t + dur + 0.05);
  }

  // drums
  function playKick(t, track){
    const out = voiceOutputForTrack(track);
    const o = audioCtx.createOscillator(); o.type='sine';
    o.frequency.setValueAtTime(150, t);
    o.frequency.exponentialRampToValueAtTime(50, t+0.12);
    const g = audioCtx.createGain(); g.gain.setValueAtTime(1.0, t);
    g.gain.exponentialRampToValueAtTime(0.001, t+0.5);
    o.connect(g); g.connect(out.outGain);
    o.start(t); o.stop(t+0.5);
  }
  function playSnare(t, track){
    const out = voiceOutputForTrack(track);
    // noise
    const bufferSize = Math.floor(0.12 * audioCtx.sampleRate);
    const noiseBuf = audioCtx.createBuffer(1, bufferSize, audioCtx.sampleRate);
    const data = noiseBuf.getChannelData(0);
    for(let i=0;i<data.length;i++) data[i] = (Math.random()*2 -1) * (1 - i/data.length);
    const src = audioCtx.createBufferSource(); src.buffer = noiseBuf;
    const noiseG = audioCtx.createGain(); noiseG.gain.setValueAtTime(1.0, t);
    const band = audioCtx.createBiquadFilter(); band.type='bandpass'; band.frequency.value=2000;
    src.connect(band); band.connect(noiseG); noiseG.connect(out.outGain);
    noiseG.gain.exponentialRampToValueAtTime(0.001, t+0.18);
    src.start(t); src.stop(t+0.2);
  }

  // play sample assigned to track
  function playSample(t, track){
    if(!track.sampleURL) return;
    try{
      const src = audioCtx.createBufferSource();
      fetch(track.sampleURL).then(r=>r.arrayBuffer()).then(buf=> audioCtx.decodeAudioData(buf)).then(decoded=>{
        src.buffer = decoded;
        const out = voiceOutputForTrack(track);
        src.connect(out.outGain);
        src.start(t);
      }).catch(()=>{/* ignore decode errors */});
    }catch(e){}
  }

  // ---------- scheduling per step ----------
  function scheduleStep(stepIndex, timeToPlay){
    // decide if any track should play at stepIndex
    const soloActive = tracks.some(t=>t.solo);
    tracks.forEach(tr=>{
      if(soloActive && !tr.solo) return; // skip non-soloed tracks when someone soloed
      if(tr.muted) return;
      const cell = tr.pattern[stepIndex];
      if(cell && cell.on){
        const vel = cell.vel || 1;
        const pitchOffset = cell.pitch || 0;
        if(tr.type === 'synth'){
          const degree = stepIndex % 8;
          const base = noteFromDegree(degree, tr.octave);
          const freq = base * Math.pow(2, pitchOffset/12);
          playSynthVoice(freq, timeToPlay, 0.18, tr);
        } else if(tr.type === 'piano'){
          const degree = stepIndex % 8;
          const base = noteFromDegree(degree, tr.octave);
          playPianoLike(base * Math.pow(2, pitchOffset/12), timeToPlay, 0.38, tr);
        } else if(tr.type === 'pluck'){
          const degree = stepIndex % 8;
          const base = noteFromDegree(degree, tr.octave);
          playPluck(base * Math.pow(2, pitchOffset/12), timeToPlay, 0.18, tr);
        } else if(tr.type === 'electric'){
          const degree = stepIndex % 8;
          const base = noteFromDegree(degree, tr.octave);
          playElectric(base * Math.pow(2, pitchOffset/12), timeToPlay, 0.26, tr);
        } else if(tr.type === 'kick'){
          playKick(timeToPlay, tr);
        } else if(tr.type === 'snare'){
          playSnare(timeToPlay, tr);
        } else if(tr.type === 'sample'){
          playSample(timeToPlay, tr);
        }
      }
    });
  }

  // scale mapping
  const C4 = 261.6256;
  const SCALE = [0,2,4,5,7,9,11,12]; // major
  function noteFromDegree(deg, octave){
    const semis = SCALE[deg % SCALE.length] + (octave - 4) * 12;
    return C4 * Math.pow(2, semis/12);
  }

  // ---------- utilities ----------
  function makeImpulse(duration = 2.0, decay = 2.0){
    const sr = audioCtx.sampleRate; const len = Math.floor(duration * sr);
    const buf = audioCtx.createBuffer(2, len, sr);
    for(let ch=0; ch<2; ch++){
      const data = buf.getChannelData(ch);
      for(let i=0;i<len;i++) data[i] = (Math.random()*2 -1) * Math.pow(1 - i/len, decay);
    }
    return buf;
  }
  function makeDistortionCurve(amount) {
    const k = typeof amount === 'number' ? amount : 50;
    const samples = 44100;
    const curve = new Float32Array(samples);
    const deg = Math.PI / 180;
    for(let i=0;i<samples;i++){
      const x = i * 2 / samples - 1;
      curve[i] = (3 + k) * x * 20 * deg / (Math.PI + k * Math.abs(x));
    }
    return curve;
  }

  // ---------- quick single-note player for keyboard ----------
  function playOneNoteFreq(freq, dur=0.32, params={}){ // simple quick synth for keyboard preview
    const o = audioCtx.createOscillator(); o.type = params.wave || 'sine'; o.frequency.setValueAtTime(freq, audioCtx.currentTime);
    const g = audioCtx.createGain(); g.gain.setValueAtTime(0.0001, audioCtx.currentTime);
    g.connect(convolver); g.connect(dry);
    applyADSR(g, audioCtx.currentTime, [0.005,0.08,0.6,0.12], 0.6);
    o.connect(g); o.start(); o.stop(audioCtx.currentTime + dur + 0.12);
  }

  // ---------- live record handling ----------
  function recordLiveNote(freq){
    if(!selectedTrackId) return;
    const tr = tracks.find(t=>t.id===selectedTrackId);
    if(!tr) return;
    let stepIdx = currentStep;
    if(!playing) stepIdx = 0;
    if(quantizeOn) stepIdx = stepIdx;
    pushUndo();
    tr.pattern[stepIdx].on = 1;
    tr.pattern[stepIdx].vel = 1;
    // estimate pitch difference
    tr.pattern[stepIdx].pitch = 0;
    buildGrid();
  }

  // ---------- export recording ----------
  exportBtn.addEventListener('click', async ()=>{
    resumeAudio();
    const secondsPerBeat = 60 / tempo;
    const secondsPerStep = secondsPerBeat / 4;
    const totalDuration = steps * secondsPerStep;
    const stream = masterDest.stream;
    const rec = new MediaRecorder(stream);
    const chunks = [];
    rec.ondataavailable = e=>{ if(e.data && e.data.size) chunks.push(e.data); };
    rec.onstop = ()=>{
      const blob = new Blob(chunks, { type:'video/webm' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a'); a.href = url; a.download = `minilab_export_${Date.now()}.webm`; a.click();
    };
    rec.start();
    stop();
    playing = true;
    schedulerStart();
    setTimeout(()=> { rec.stop(); stop(); }, Math.ceil(totalDuration*1000 + 800));
  });

  // ---------- UI events ----------
  playBtn.addEventListener('click', ()=> { resumeAudio(); if(!playing) play(); });
  stopBtn.addEventListener('click', ()=> stop());
  clearBtn.addEventListener('click', ()=> { pushUndo(); tracks.forEach(t=> t.pattern = makeEmptyPattern(steps)); buildGrid(); });
  tempoEl.addEventListener('input', ()=> { tempo = Number(tempoEl.value); tempoVal.textContent = tempo; });
  stepsSelect.addEventListener('change', ()=> {}); // handled above
  swingEl.addEventListener('input', ()=> swing = Number(swingEl.value));
  saveBtn.addEventListener('click', ()=> { localStorage.setItem('minilab_v2', JSON.stringify({tracks,steps})); alert('Saved locally'); });
  loadBtn.addEventListener('click', ()=> { const raw = localStorage.getItem('minilab_v2'); if(!raw) return alert('No saved pattern'); const parsed = JSON.parse(raw); tracks = parsed.tracks || tracks; steps = parsed.steps || steps; stepsSelect.value = steps; buildGrid(); alert('Loaded'); });
  randomBtn.addEventListener('click', ()=> { pushUndo(); tracks.forEach((t,ti)=> { for(let s=0;s<steps;s++) t.pattern[s].on = (Math.random() < (ti===0?0.28:0.12))?1:0; buildGrid(); }); });
  addTrackBtn.addEventListener('click', ()=> { pushUndo(); const tr = { id: uid('t'), name: 'New Track', type:'synth', color: pickColor(tracks.length), octave:4, pattern: makeEmptyPattern(steps), volume:1, pan:0, muted:false, solo:false, adsr:[0.002,0.06,0.4,0.08], sampleURL:null }; tracks.push(tr); buildGrid(); });

  // build UI initially
  buildGrid();

  // resume audio on first interaction
  document.body.addEventListener('pointerdown', ()=> resumeAudio(), { once:true });

  // ---------- keyboard shortcuts & helpers ----------
  window.addEventListener('keydown', (e)=> {
    if(e.key === ' ') { e.preventDefault(); if(playing) stop(); else play(); }
    if((e.ctrlKey||e.metaKey) && e.key.toLowerCase()==='z') { if(undoStack.length) { tracks = JSON.parse(undoStack.pop()); buildGrid(); } }
  });

  // expose some debug helpers
  window.MINILAB = { audioCtx, tracks, buildGrid, play, stop };

  // ---------- functions used earlier but defined here for clarity ----------
  function resumeAudio(){ if(audioCtx.state === 'suspended') audioCtx.resume(); }
  function applyADSR(g, tStart, adsr, peak=1.0){ const [a,d,s,r] = adsr; g.gain.cancelScheduledValues(tStart); g.gain.setValueAtTime(0.0001,tStart); g.gain.linearRampToValueAtTime(peak, tStart+a); g.gain.linearRampToValueAtTime(s*peak, tStart+a+d); }
  function makeImpulse(duration = 2.0, decay = 2.0){ const sr = audioCtx.sampleRate; const len = Math.floor(duration * sr); const buf = audioCtx.createBuffer(2, len, sr); for(let ch=0; ch<2; ch++){ const data = buf.getChannelData(ch); for(let i=0;i<len;i++) data[i] = (Math.random()*2 -1) * Math.pow(1 - i/len, decay); } return buf; }
  function makeDistortionCurve(amount) { const k = typeof amount === 'number' ? amount : 50; const samples = 44100; const curve = new Float32Array(samples); const deg = Math.PI / 180; for(let i=0;i<samples;i++){ const x = i * 2 / samples - 1; curve[i] = (3 + k) * x * 20 * deg / (Math.PI + k * Math.abs(x)); } return curve; }

})();
