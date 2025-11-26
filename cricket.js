// js/cricket.js
// Full "Option C" — Cricket page: batting/bowling flows + upload + realtime comments + coach replies

// Imports (make sure js/firebase.js exports auth, db, storage; and auth.js exports onAuth)
import { auth, db, storage } from './firebase.js';
import { onAuth } from './auth.js';

import {
  collection,
  addDoc,
  query,
  where,
  orderBy,
  onSnapshot,
  serverTimestamp,
  doc
} from 'https://www.gstatic.com/firebasejs/9.23.0/firebase-firestore.js';

import {
  ref as sref,
  uploadBytesResumable,
  getDownloadURL
} from 'https://www.gstatic.com/firebasejs/9.23.0/firebase-storage.js';

/* -------------------------
   DOM references & state
   ------------------------- */
const panel = document.getElementById('panel');
const modal = document.getElementById('modal');
const modalTitle = document.getElementById('modal-title');
const modalOptions = document.getElementById('modal-options');
const modalCancel = document.getElementById('modal-cancel');

let currentUser = null;          // { uid, email, role, ... }
let uploadsUnsub = null;         // listener for current uploads list
let repliesUnsubs = {};          // map uploadId -> unsubscribe fn

// Styles / choices used in flows
const battingHands = [
  { label: 'Right-hand Batsman', value: 'right' },
  { label: 'Left-hand Batsman', value: 'left' }
];
const battingPositions = [
  { label: 'Opener', value: 'opener' },
  { label: 'Middle Order', value: 'middle' },
  { label: 'Finisher', value: 'finisher' },
  { label: 'Lower Order', value: 'lower' }
];

const bowlingArms = [
  { label: 'Right Arm', value: 'right-arm' },
  { label: 'Left Arm', value: 'left-arm' }
];
const bowlingTypes = [
  { label: 'Fast', value: 'fast' },
  { label: 'Medium Fast', value: 'medium' },
  { label: 'Leg Spin', value: 'leg-spin' },
  { label: 'Off Spin', value: 'off-spin' },
  { label: 'Chinaman', value: 'chinaman' }
];

/* -------------------------
   Auth - subscribe to user
   ------------------------- */
onAuth(user => {
  currentUser = user;
  // optional: update UI (avatar, login button) if you have one
});

/* -------------------------
   Tab wiring
   ------------------------- */
document.querySelectorAll('.tab-btn').forEach(btn => {
  btn.addEventListener('click', () => handleTab(btn.dataset.target));
});

function handleTab(type) {
  // clear previous listeners when switching sections
  if (uploadsUnsub) { uploadsUnsub(); uploadsUnsub = null; }
  Object.values(repliesUnsubs).forEach(un => typeof un === 'function' && un());
  repliesUnsubs = {};

  panel.innerHTML = '';
  if (type === 'batting') chooseBattingHand();
  else chooseBowlingHand();
}

/* -------------------------
   Flow: Batting
   ------------------------- */
function chooseBattingHand() {
  openModal('Choose Your Batting Hand', battingHands, hand => {
    openModal('Select Your Batting Position', battingPositions, position => {
      modal.classList.add('hidden');
      startUploadFlow({ kind: 'batting', hand, position });
    });
  });
}

/* -------------------------
   Flow: Bowling
   ------------------------- */
function chooseBowlingHand() {
  openModal('Choose Bowling Arm', bowlingArms, arm => {
    openModal('Select Bowling Type', bowlingTypes, type => {
      modal.classList.add('hidden');
      startUploadFlow({ kind: 'bowling', arm, type });
    });
  });
}

/* -------------------------
   startUploadFlow - builds upload UI and sets up listeners
   opts contains: kind='batting'|'bowling', and details (hand/position or arm/type)
   ------------------------- */
function startUploadFlow(opts) {
  const titleParts = [];
  titleParts.push(capitalize(opts.kind));
  if (opts.hand) titleParts.push(`${opts.hand}-hand`);
  if (opts.position) titleParts.push(capitalize(opts.position));
  if (opts.arm) titleParts.push(opts.arm);
  if (opts.type) titleParts.push(opts.type);

  const title = titleParts.join(' — ');

  panel.innerHTML = `
    <div class="upload-panel slide">
      <h2>${title}</h2>

      <div class="upload-grid">
        <div class="upload-left upload-card">
          <div id="preview" class="file-preview">No video selected</div>

          <label class="file-label">
            <input id="fileInput" type="file" accept="video/*" />
            <span class="choose-file-btn">Choose Video</span>
          </label>

          <div id="progressWrap" class="progress-wrap hidden">
            <div id="progressBar" class="progress-bar"></div>
            <div id="progressText" class="progress-text">0%</div>
          </div>

          <div id="uploadStatus" class="upload-status muted"></div>
        </div>

        <div class="upload-right upload-card">
          <label>Describe what you want feedback on (timestamps, drills):</label>
          <textarea id="msg" placeholder="e.g. please check my back-foot drive at 0:14"></textarea>

          <div class="actions" style="margin-top:12px">
            <button id="uploadBtn" class="btn">Upload & Post</button>
            <button id="saveDraftBtn" class="btn ghost">Save Draft (local)</button>
          </div>

          <hr style="margin:16px 0" />

          <h3>Recent uploads for this selection</h3>
          <div id="uploadsList" class="uploads-list"></div>
        </div>
      </div>
    </div>
  `;

  // DOM refs inside panel
  const fileInput = document.getElementById('fileInput');
  const preview = document.getElementById('preview');
  const uploadBtn = document.getElementById('uploadBtn');
  const msg = document.getElementById('msg');
  const progressWrap = document.getElementById('progressWrap');
  const progressBar = document.getElementById('progressBar');
  const progressText = document.getElementById('progressText');
  const uploadStatus = document.getElementById('uploadStatus');
  const uploadsList = document.getElementById('uploadsList');
  const saveDraftBtn = document.getElementById('saveDraftBtn');

  // preview on file selection
  fileInput.addEventListener('change', (e) => {
    const f = e.target.files[0];
    if (!f) { preview.textContent = 'No video selected'; return; }
    const url = URL.createObjectURL(f);
    preview.innerHTML = `<video controls src="${url}" style="width:100%;height:220px;object-fit:cover;border-radius:8px"></video>`;
  });

  // Save draft locally (quick feature)
  saveDraftBtn.addEventListener('click', () => {
    const draft = { opts, message: msg.value, storedAt: Date.now() };
    localStorage.setItem('cricket_draft', JSON.stringify(draft));
    alert('Draft saved locally.');
  });

  // Upload handler: Firebase Storage + Firestore
  uploadBtn.addEventListener('click', async () => {
    if (!currentUser) { alert('Please sign in to upload.'); return; }
    const file = fileInput.files[0];
    if (!file) { alert('Please choose a video file first.'); return; }
    // build a friendly metadata object
    const metadata = {
      uid: currentUser.uid,
      email: currentUser.email || null,
      sport: 'cricket',
      kind: opts.kind,
      detail: opts, // store hand/position or arm/type for easy filtering
      message: msg.value || '',
      createdAt: serverTimestamp()
    };

    // storage path: uploads/cricket/uid/timestamp_filename
    const path = `uploads/cricket/${currentUser.uid}/${Date.now()}_${sanitizeFilename(file.name)}`;
    const storageRef = sref(storage, path);
    const uploadTask = uploadBytesResumable(storageRef, file);

    // show progress UI
    progressWrap.classList.remove('hidden');
    progressBar.style.width = '0%';
    progressText.textContent = '0%';
    uploadStatus.textContent = 'Uploading...';

    uploadTask.on('state_changed',
      (snap) => {
        const pct = Math.round((snap.bytesTransferred / snap.totalBytes) * 100);
        progressBar.style.width = pct + '%';
        progressText.textContent = pct + '%';
      },
      (err) => {
        uploadStatus.textContent = `Upload failed: ${err.message}`;
        console.error('Upload error', err);
        alert('Upload failed: ' + err.message);
      },
      async () => {
        // success
        const url = await getDownloadURL(uploadTask.snapshot.ref);
        // save metadata in Firestore
        try {
          const uploadsCol = collection(db, 'uploads');
          const docRef = await addDoc(uploadsCol, {
            ...metadata,
            videoURL: url
          });
          uploadStatus.textContent = 'Upload complete.';
          // reset UI
          msg.value = '';
          fileInput.value = '';
          preview.textContent = 'No video selected';
          progressBar.style.width = '0%';
          progressText.textContent = '0%';
          progressWrap.classList.add('hidden');
          alert('Uploaded! The video is now visible to coaches and listed below.');
          // optional: scroll to newly added upload (it will appear through realtime listener)
        } catch (err) {
          console.error('Firestore save error', err);
          alert('Upload saved but failed to record metadata: ' + err.message);
        }
      }
    );
  });

  // Start real-time listener for uploads that match this selection
  // Build a query: sport == 'cricket' AND kind == opts.kind
  // For finer filtering we stored `detail` object; Firestore doesn't query nested arbitrary objects easily.
  // We'll filter client-side for detail fields.
  const q = query(collection(db, 'uploads'), where('sport', '==', 'cricket'), where('kind', '==', opts.kind), orderBy('createdAt', 'desc'));
  uploadsUnsub = onSnapshot(q, (snap) => {
    uploadsList.innerHTML = '';
    snap.forEach(docSnap => {
      const u = docSnap.data();
      const id = docSnap.id;
      // client-side filter: ensure detail matches opts
      if (!detailMatches(u.detail, opts)) return;
      const card = renderUploadCard(id, u);
      uploadsList.appendChild(card);
      // attach replies listener for this upload
      if (!repliesUnsubs[id]) {
        repliesUnsubs[id] = listenForReplies(id, card.querySelector('.replies'));
      }
    });
  }, (err) => {
    console.error('Realtime uploads error', err);
  });
}

/* -------------------------
   Helper: render upload card
   returns DOM element
   ------------------------- */
function renderUploadCard(id, data) {
  const card = document.createElement('div');
  card.className = 'upload-card-small';
  card.innerHTML = `
    <div class="upload-meta">
      <div><strong>${escapeHtml(data.email || 'Unknown')}</strong></div>
      <div class="muted">${formatTimestamp(data.createdAt)}</div>
      <div class="muted small">Kind: ${escapeHtml(data.kind)}</div>
    </div>

    <div class="upload-video" style="margin-top:8px">
      <video controls src="${escapeAttr(data.videoURL)}" style="width:100%;max-height:280px;border-radius:8px"></video>
    </div>

    <div class="upload-message" style="margin-top:8px">${escapeHtml(data.message || '')}</div>

    <div class="replies" style="margin-top:10px"></div>

    <div class="reply-ui" style="margin-top:10px"></div>
  `;

  const replyUI = card.querySelector('.reply-ui');
  const repliesContainer = card.querySelector('.replies');

  // If current user is coach => show reply box; players can still view replies.
  if (currentUser && currentUser.role === 'coach') {
    const ta = document.createElement('textarea');
    ta.placeholder = 'Write feedback for this upload... (you can add timestamps)';

    const sendBtn = document.createElement('button');
    sendBtn.className = 'btn';
    sendBtn.textContent = 'Send Reply';

    sendBtn.addEventListener('click', async () => {
      const text = ta.value.trim();
      if (!text) { alert('Please write a reply.'); return; }
      try {
        await addDoc(collection(db, 'uploads', id, 'replies'), {
          uid: currentUser.uid,
          email: currentUser.email || null,
          text,
          createdAt: serverTimestamp()
        });
        ta.value = '';
      } catch (err) {
        console.error('Reply error', err);
        alert('Failed to post reply: ' + err.message);
      }
    });

    replyUI.appendChild(ta);
    replyUI.appendChild(sendBtn);
  } else {
    // if not coach, show hint to login as coach
    const info = document.createElement('div');
    info.className = 'muted';
    info.textContent = 'Coaches can reply here with feedback.';
    replyUI.appendChild(info);
  }

  return card;
}

/* -------------------------
   Real-time replies listener for uploadId
   returns unsubscribe function
   ------------------------- */
function listenForReplies(uploadId, container) {
  const repliesCol = collection(db, 'uploads', uploadId, 'replies');
  const q = query(repliesCol, orderBy('createdAt', 'asc'));
  const unsub = onSnapshot(q, (snap) => {
    container.innerHTML = '';
    snap.forEach(r => {
      const d = r.data();
      const div = document.createElement('div');
      div.className = 'reply-item';
      div.innerHTML = `<strong>${escapeHtml(d.email || 'Coach')}</strong> <span class="muted small"> — ${formatTimestamp(d.createdAt)}</span><div>${escapeHtml(d.text)}</div>`;
      container.appendChild(div);
    });
  }, (err) => {
    console.error('Replies snapshot error', err);
  });
  return unsub;
}

/* -------------------------
   Modal helpers
   ------------------------- */
function openModal(title, options, callback) {
  modalTitle.textContent = title;
  modalOptions.innerHTML = '';
  options.forEach(opt => {
    const b = document.createElement('button');
    b.className = 'option-btn';
    b.textContent = opt.label;
    b.addEventListener('click', () => {
      callback(opt.value);
    });
    modalOptions.appendChild(b);
  });
  modal.classList.remove('hidden');
  // focus first button for accessibility
  requestAnimationFrame(() => {
    const first = modalOptions.querySelector('button');
    if (first) first.focus();
  });
}

modalCancel.addEventListener('click', () => {
  modal.classList.add('hidden');
});

/* -------------------------
   Utility helpers
   ------------------------- */
function capitalize(s) {
  if (!s) return '';
  return s.charAt(0).toUpperCase() + s.slice(1);
}

function sanitizeFilename(name) {
  return name.replace(/[^a-z0-9.\-_]/gi, '_');
}

function formatTimestamp(ts) {
  // Firestore serverTimestamp may be a Timestamp object or null while pending; handle gracefully
  if (!ts) return '';
  try {
    // If ts has toDate (Firestore Timestamp)
    if (typeof ts.toDate === 'function') {
      return new Date(ts.toDate()).toLocaleString();
    }
    // if it's a number (Date.now)
    if (typeof ts === 'number') {
      return new Date(ts).toLocaleString();
    }
    // if it's an ISO string
    return new Date(ts).toLocaleString();
  } catch (e) {
    return '';
  }
}

function escapeHtml(str) {
  if (!str) return '';
  return String(str).replace(/[&<>"']/g, function (m) {
    return ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[m];
  });
}

function escapeAttr(s) {
  return escapeHtml(s);
}

function detailMatches(detailObj = {}, opts = {}) {
  // detailObj contains the object we saved; compare relevant fields
  // For batting: opts = { kind:'batting', hand:'right', position:'opener' }
  // For bowling: opts = { kind:'bowling', arm:'right-arm', type:'fast' }
  // We saved the raw opts object as 'detail' so we can compare fields present in opts:
  for (const k of Object.keys(opts)) {
    if (k === 'kind') continue;
    // if opts has property and detailObj[k] exists (or detailObj contains nested)
    if (opts[k] == null) continue;
    // If detailObj may store nested similarly - here we allow equality by stringifying
    if (String(opts[k]) !== String(detailObj[k])) {
      return false;
    }
  }
  return true;
}

/* -------------------------
   Clean-up before unload
   ------------------------- */
window.addEventListener('beforeunload', () => {
  if (uploadsUnsub) uploadsUnsub();
  Object.values(repliesUnsubs).forEach(u => typeof u === 'function' && u());
});
