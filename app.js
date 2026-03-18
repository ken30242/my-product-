import React, { useState, useEffect, useRef, useCallback } from "react";
import {
  collection, addDoc, doc, updateDoc, deleteDoc, getDoc, setDoc,
  query, orderBy, serverTimestamp, onSnapshot, where, getDocs
} from "firebase/firestore";
import {
  getAuth, createUserWithEmailAndPassword, signInWithEmailAndPassword,
  signOut, onAuthStateChanged, sendPasswordResetEmail
} from "firebase/auth";
import { db } from "./firebase";
import "./App.css";

const auth = getAuth();

// ─── CONFIG ───────────────────────────────────────────────────
const SUPER_ADMIN_EMAILS = (process.env.REACT_APP_SUPER_ADMIN_EMAILS || "").split(",").map(e => e.trim()).filter(Boolean);
const ADMIN_SECRET = process.env.REACT_APP_ADMIN_SECRET || "";
const BANK_INFO = { bank: process.env.REACT_APP_BANK_NAME || "", account: process.env.REACT_APP_BANK_ACCOUNT || "", name: process.env.REACT_APP_BANK_HOLDER || "" };
const TRUEMONEY_INFO = { phone: process.env.REACT_APP_TRUEMONEY_PHONE || "", name: process.env.REACT_APP_TRUEMONEY_NAME || "" };
const GICONS = { Steam: "🎮", PlayStation: "🎯", Xbox: "💚", Nintendo: "🍄", Mobile: "📱", Other: "🕹️", All: "🎮" };
const TOP_AMOUNTS = [50, 100, 200, 500, 1000];
// TOPUP_GAMES จัดการผ่าน Admin Panel > จัดการเกม (Firestore: topupgame_packages)

const mkKey = cat => { const p = (cat || "KEY").toUpperCase().slice(0, 3); const r = () => Math.random().toString(36).slice(2, 6).toUpperCase(); return `${p}-${r()}-${r()}-${r()}`; };
const mkRef = () => "REF" + Date.now().toString(36).toUpperCase() + Math.random().toString(36).slice(2, 5).toUpperCase();

// ─── HELPERS ──────────────────────────────────────────────────
function Toast({ t }) { if (!t) return null; return <div className={`toast ${t.type === "error" ? "toast-error" : "toast-success"}`}>{t.msg}</div>; }
function useToast() { const [t, setT] = useState(null); const show = useCallback((msg, type = "success") => { setT({ msg, type }); setTimeout(() => setT(null), 4000); }, []); return [t, show]; }

// ─── CONFIRM MODAL ────────────────────────────────────────────
function ConfirmModal({ config, onConfirm, onCancel }) {
  if (!config) return null;
  const { title, message, confirmText = "ตกลง", cancelText = "ยกเลิก", type = "default" } = config;
  const colors = {
    danger:  { accent: "#ef4444", btnBg: "linear-gradient(135deg,#b91c1c,#ef4444)" },
    success: { accent: "#10b981", btnBg: "linear-gradient(135deg,#065f46,#10b981)" },
    warning: { accent: "#f59e0b", btnBg: "linear-gradient(135deg,#92400e,#f59e0b)" },
    default: { accent: "#8b5cf6", btnBg: "linear-gradient(135deg,#6d28d9,#8b5cf6)" },
  }[type] || { accent: "#8b5cf6", btnBg: "linear-gradient(135deg,#6d28d9,#8b5cf6)" };
  return (
    <div className="confirm-overlay" onClick={e => e.target.classList.contains("confirm-overlay") && onCancel()}>
      <div className="confirm-box" style={{ borderColor: colors.accent + "44" }}>
        <div style={{ height: 3, background: colors.btnBg, borderRadius: "12px 12px 0 0", margin: "-1px -1px 0" }} />
        <div style={{ padding: "22px 22px 20px" }}>
          {title && <div style={{ fontSize: 15, fontWeight: 800, color: "var(--tx)", marginBottom: 8, lineHeight: 1.3 }}>{title}</div>}
          <div style={{ fontSize: 13, color: "var(--tx2)", lineHeight: 1.7, marginBottom: 20, whiteSpace: "pre-line" }}>{message}</div>
          <div style={{ display: "flex", gap: 10 }}>
            <button className="confirm-cancel-btn" onClick={onCancel} style={{ flex: 1 }}>{cancelText}</button>
            <button className="confirm-ok-btn" onClick={onConfirm}
              style={{ flex: 1.4, background: colors.btnBg, boxShadow: `0 4px 16px ${colors.accent}44` }}>
              {confirmText}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

function useConfirm() {
  const [config, setConfig] = useState(null);
  const resolveRef = useRef(null);
  const confirm = useCallback((cfg) => new Promise(resolve => {
    resolveRef.current = resolve;
    setConfig(cfg);
  }), []);
  const handleConfirm = useCallback(() => { setConfig(null); resolveRef.current?.(true); }, []);
  const handleCancel  = useCallback(() => { setConfig(null); resolveRef.current?.(false); }, []);
  const modal = <ConfirmModal config={config} onConfirm={handleConfirm} onCancel={handleCancel} />;
  return [confirm, modal];
}

function Overlay({ onClose, children, wide, xl }) {
  return <div className="overlay" style={{ zIndex: 1000 }} onClick={e => e.target.classList.contains("overlay") && onClose?.()}><div className={`modal ${wide ? "modal-wide" : ""} ${xl ? "modal-xl" : ""}`}>{children}</div></div>;
}
function PwInput({ value, onChange, placeholder, onKeyDown }) {
  const [show, setShow] = useState(false);
  return <div className="pw-wrap"><input type={show ? "text" : "password"} value={value} onChange={onChange} placeholder={placeholder || "••••••••"} onKeyDown={onKeyDown} /><button className="pw-eye" type="button" onClick={() => setShow(s => !s)}>{show ? "🙈" : "👁️"}</button></div>;
}
const toBase64 = file => new Promise(res => { const r = new FileReader(); r.onload = () => res(r.result); r.readAsDataURL(file); });

// ─── DATE HELPERS (Safari-safe) ───────────────────────────────
const fmtDate = (ts) => {
  try {
    const d = ts?.toDate ? ts.toDate() : (ts instanceof Date ? ts : null);
    if (!d) return "—";
    const pad = n => String(n).padStart(2, "0");
    return `${pad(d.getDate())}/${pad(d.getMonth() + 1)}/${d.getFullYear()} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
  } catch (_) { return "—"; }
};
const fmtTime = (ts) => {
  try {
    const d = ts?.toDate ? ts.toDate() : (ts instanceof Date ? ts : null);
    if (!d) return "";
    const pad = n => String(n).padStart(2, "0");
    return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
  } catch (_) { return ""; }
};

function CaptchaGate({ onPass }) {
  const [q, setQ] = useState(null); const [st, setSt] = useState("idle");
  const newQ = useCallback(() => {
    const a = Math.floor(Math.random() * 12) + 1, b = Math.floor(Math.random() * 12) + 1;
    const ops = [{ label: `${a} + ${b}`, ans: a + b }, { label: `${a + b} - ${b}`, ans: a }, { label: `${a} x ${b}`, ans: a * b }];
    const op = ops[Math.floor(Math.random() * ops.length)];
    const opts = new Set([op.ans]); while (opts.size < 4) opts.add(Math.floor(Math.random() * 60) + 2);
    setQ({ q: `${op.label} = ?`, ans: op.ans, opts: [...opts].sort(() => Math.random() - .5) }); setSt("idle");
  }, []);
  useEffect(() => { newQ(); }, [newQ]);
  const guess = v => { if (v === q.ans) { setSt("correct"); setTimeout(onPass, 500); } else { setSt("wrong"); setTimeout(newQ, 700); } };
  if (!q) return null;
  return <div className="captcha-gate"><div className="captcha-box"><div className="captcha-logo">KEYSHOP</div><div className="captcha-sub">ยืนยันว่าคุณเป็นมนุษย์</div><div className="captcha-question">{q.q}</div><div className="captcha-options">{q.opts.map(o => <button key={o} className={`captcha-opt ${st === "wrong" && o !== q.ans ? "wrong" : ""} ${st === "correct" && o === q.ans ? "correct" : ""}`} onClick={() => st === "idle" && guess(o)}>{o}</button>)}</div><div className="captcha-refresh" onClick={newQ}>🔄 เปลี่ยนโจทย์</div></div></div>;
}

// ─── AUTH GATE ────────────────────────────────────────────────
function AuthGate({ showToast }) {
  const [mode, setMode] = useState("login");
  const [email, setEmail] = useState("");
  const [pw, setPw] = useState("");
  const [name, setName] = useState("");
  const [loading, setLoading] = useState(false);
  const [resetSent, setResetSent] = useState(false);

  const doAuth = async () => {
    if (!email || !pw) { showToast("กรุณากรอกข้อมูลให้ครบ", "error"); return; }
    setLoading(true);
    try {
      if (mode === "login") {
        await signInWithEmailAndPassword(auth, email, pw);
        showToast("✅ เข้าสู่ระบบสำเร็จ!");
      } else {
        if (!name.trim()) { showToast("กรุณากรอกชื่อ", "error"); setLoading(false); return; }
        const cred = await createUserWithEmailAndPassword(auth, email, pw);
        await setDoc(doc(db, "users", cred.user.uid), {
          uid: cred.user.uid, displayName: name.trim(), email,
          balance: 0, bio: "", avatarUrl: "",
          createdAt: serverTimestamp(), lastSeen: serverTimestamp(),
          online: true, role: "user"
        });
        showToast("🎉 สมัครสมาชิกสำเร็จ!");
      }
    } catch (e) {
      const m = {
        "auth/user-not-found": "ไม่พบบัญชีนี้",
        "auth/invalid-credential": "อีเมลหรือรหัสผ่านไม่ถูกต้อง",
        "auth/wrong-password": "รหัสผ่านไม่ถูกต้อง",
        "auth/email-already-in-use": "อีเมลนี้ถูกใช้แล้ว",
        "auth/weak-password": "รหัสผ่านต้องมีอย่างน้อย 6 ตัว",
        "auth/invalid-email": "รูปแบบอีเมลไม่ถูกต้อง"
      };
      showToast(m[e.code] || e.message, "error");
    }
    setLoading(false);
  };

  const doReset = async () => {
    if (!email.trim()) { showToast("กรุณากรอก Email", "error"); return; }
    setLoading(true);
    try {
      await sendPasswordResetEmail(auth, email.trim());
      setResetSent(true);
    } catch (e) {
      showToast(e.code === "auth/user-not-found" ? "ไม่พบบัญชีนี้" : e.message, "error");
    }
    setLoading(false);
  };

  return (
    <div style={{
      minHeight: "100vh",
      minHeight: "100dvh", /* รองรับมือถือ — กัน keyboard overlap */
      background: "radial-gradient(ellipse at 50% 0%, #1a0533 0%, #070711 60%)",
      display: "flex",
      flexDirection: "column",
      alignItems: "center",
      justifyContent: "center",
      padding: "16px 16px calc(16px + env(safe-area-inset-bottom, 0px))",
      fontFamily: "Kanit, sans-serif",
    }}>
      <div style={{
        width: "100%",
        maxWidth: 400,
        background: "rgba(255,255,255,0.04)",
        border: "1px solid rgba(139,92,246,0.25)",
        borderRadius: 24,
        padding: "32px 24px",
        boxShadow: "0 24px 80px rgba(139,92,246,0.18)",
      }}>

        {/* Logo */}
        <div style={{ textAlign: "center", marginBottom: 24 }}>
          <div style={{ fontSize: 40, marginBottom: 6 }}>⚡</div>
          <div style={{ fontFamily: "Rajdhani, sans-serif", fontSize: 28, fontWeight: 800, color: "#a855f7", letterSpacing: 2 }}>KEYSHOP</div>
          <div style={{ fontSize: 12, color: "var(--tx3)", marginTop: 4 }}>เว็บขายรหัสเกมส์พรีเมียม</div>
        </div>

        {mode === "forgot" ? (
          <>
            <div style={{ fontSize: 16, fontWeight: 700, color: "var(--tx)", marginBottom: 8, textAlign: "center" }}>🔑 ลืมรหัสผ่าน</div>
            {!resetSent ? (
              <>
                <div style={{ fontSize: 13, color: "var(--tx3)", marginBottom: 16, textAlign: "center", lineHeight: 1.5 }}>
                  กรอก Email ที่ใช้สมัคร ระบบจะส่ง<strong style={{ color: "#a855f7" }}> ลิงก์รีเซ็ต </strong>ทันที
                </div>
                <div className="form-group">
                  <label>Email</label>
                  <input type="email" inputMode="email" autoComplete="email"
                    value={email} onChange={e => setEmail(e.target.value)}
                    placeholder="email@example.com"
                    onKeyDown={e => e.key === "Enter" && doReset()}
                    style={{ fontSize: 16 /* กัน iOS zoom */ }} />
                </div>
                <button className="btn-primary btn-full"
                  onClick={doReset} disabled={loading}
                  style={{ padding: "14px", fontSize: 15, borderRadius: 12, touchAction: "manipulation" }}>
                  {loading ? "⏳ กำลังส่ง..." : "📧 ส่งลิงก์รีเซ็ต"}
                </button>
              </>
            ) : (
              <div style={{ textAlign: "center", padding: "16px", background: "rgba(16,185,129,0.08)", borderRadius: 12, fontSize: 13, lineHeight: 1.7 }}>
                ✅ ส่งลิงก์ไปที่ <strong>{email}</strong> แล้ว<br />
                📌 เช็ค Inbox หรือ Spam ด้วยนะครับ
              </div>
            )}
            <button onClick={() => { setMode("login"); setResetSent(false); }}
              style={{ display: "block", margin: "16px auto 0", background: "none", border: "none", color: "#a855f7", fontSize: 13, cursor: "pointer", touchAction: "manipulation" }}>
              ← กลับ
            </button>
          </>
        ) : (
          <>
            {/* Tabs */}
            <div style={{ display: "flex", background: "rgba(255,255,255,0.05)", borderRadius: 12, padding: 4, marginBottom: 24, gap: 4 }}>
              {[["login", "เข้าสู่ระบบ"], ["register", "สมัครสมาชิก"]].map(([m, label]) => (
                <button key={m} onClick={() => setMode(m)}
                  style={{
                    flex: 1, padding: "10px 8px", borderRadius: 9, border: "none",
                    fontFamily: "Kanit, sans-serif", fontSize: 13, fontWeight: 700,
                    cursor: "pointer", touchAction: "manipulation", transition: "all 0.2s",
                    background: mode === m ? "#7c3aed" : "transparent",
                    color: mode === m ? "#fff" : "var(--tx3)",
                    boxShadow: mode === m ? "0 2px 8px rgba(124,58,237,0.4)" : "none",
                  }}>
                  {label}
                </button>
              ))}
            </div>

            {/* Fields */}
            {mode === "register" && (
              <div className="form-group">
                <label>ชื่อที่แสดง (ชื่อเล่น)</label>
                <input value={name} onChange={e => setName(e.target.value)}
                  placeholder="เช่น Kong, Player1"
                  autoComplete="nickname"
                  style={{ fontSize: 16 }} />
              </div>
            )}
            <div className="form-group">
              <label>Email</label>
              <input type="email" inputMode="email" autoComplete="email"
                value={email} onChange={e => setEmail(e.target.value)}
                placeholder="email@example.com"
                style={{ fontSize: 16 }} />
            </div>
            <div className="form-group">
              <label>รหัสผ่าน</label>
              <PwInput value={pw} onChange={e => setPw(e.target.value)}
                onKeyDown={e => e.key === "Enter" && doAuth()} />
            </div>

            {/* Submit */}
            <button className="btn-primary btn-full" onClick={doAuth} disabled={loading}
              style={{ padding: "14px", fontSize: 15, borderRadius: 12, marginTop: 4, touchAction: "manipulation" }}>
              {loading ? "⏳ กำลังดำเนินการ..." : mode === "login" ? "🔑 เข้าสู่ระบบ" : "📝 สมัครสมาชิก"}
            </button>

            {mode === "login" && (
              <button onClick={() => setMode("forgot")}
                style={{ display: "block", margin: "14px auto 0", background: "none", border: "none", color: "#a855f7", fontSize: 13, cursor: "pointer", touchAction: "manipulation" }}>
                ลืมรหัสผ่าน?
              </button>
            )}
          </>
        )}
      </div>
    </div>
  );
}

// ─── CHAT ROOM ────────────────────────────────────────────────
function ChatRoom({ chatId, chatCol = "chats", user, userDoc, isAdmin, onClose, title, subtitle }) {
  const [msgs, setMsgs] = useState([]); const [text, setText] = useState(""); const [imgFile, setImgFile] = useState(null); const [imgPrev, setImgPrev] = useState(null);
  const [pinned, setPinned] = useState([]); const bottomRef = useRef();
  const [senderProfiles, setSenderProfiles] = useState({}); // uid -> {displayName, avatarUrl}
  const prevMsgCount = useRef(0);

  useEffect(() => {
    if (!chatId) return;
    const unsub = onSnapshot(query(collection(db, chatCol, chatId, "messages"), orderBy("createdAt", "asc")), snap => {
      const all = snap.docs.map(d => ({ id: d.id, ...d.data() }));
      setMsgs(all);
      setPinned(all.filter(m => m.pinned));
      // ดึง profile ของผู้ส่งที่ยังไม่รู้จัก
      const unknownUids = [...new Set(all.map(m => m.uid).filter(uid => uid && uid !== "admin" && uid !== "system"))];
      unknownUids.forEach(uid => {
        setSenderProfiles(prev => {
          if (prev[uid]) return prev;
          getDoc(doc(db, "users", uid)).then(s => {
            if (s.exists()) setSenderProfiles(p => ({ ...p, [uid]: { displayName: s.data().displayName, avatarUrl: s.data().avatarUrl } }));
          });
          return prev;
        });
      });
      // แจ้งเตือนเมื่อมีข้อความใหม่จากอีกฝ่าย
      if (all.length > prevMsgCount.current && prevMsgCount.current > 0) {
        const latest = all[all.length - 1];
        const isFromOther = isAdmin ? latest.sender !== "admin" : latest.sender !== "user";
        if (isFromOther) {
          // เล่นเสียง notification
          try { const AC = window.AudioContext || window.webkitAudioContext; if (!AC) throw new Error("no AC"); const ctx = new AC(); const osc = ctx.createOscillator(); const gain = ctx.createGain(); osc.connect(gain); gain.connect(ctx.destination); osc.frequency.value = 880; gain.gain.setValueAtTime(0.3, ctx.currentTime); gain.gain.exponentialRampToValueAtTime(0.01, ctx.currentTime + 0.3); osc.start(); osc.stop(ctx.currentTime + 0.3); } catch (_) { }
        }
      }
      prevMsgCount.current = all.length;
    });
    // FIX: ใช้ setDoc merge แทน updateDoc เพื่อป้องกัน "No document to update" error
    setDoc(doc(db, chatCol, chatId), { [isAdmin ? "unreadAdmin" : "unreadUser"]: false }, { merge: true }).catch(() => { });
    return unsub;
  }, [chatId, chatCol, isAdmin]);
  useEffect(() => {
    try {
      bottomRef.current?.scrollIntoView({ behavior: "smooth" });
    } catch (_) {
      bottomRef.current?.scrollIntoView();
    }
  }, [msgs]);

  const pickImg = e => { const f = e.target.files[0]; if (!f) return; setImgFile(f); const r = new FileReader(); r.onload = ev => setImgPrev(ev.target.result); r.readAsDataURL(f); };
  const removeImg = () => { setImgFile(null); setImgPrev(null); };
  const send = async () => {
    if (!text.trim() && !imgFile) return;
    const t = text.trim(); setText("");
    let imageBase64 = null;
    if (imgFile) { imageBase64 = await toBase64(imgFile); setImgFile(null); setImgPrev(null); }
    const senderName = isAdmin
      ? (userDoc?.displayName || user.email?.split("@")[0] || "Admin")
      : (userDoc?.displayName || user.email);
    await addDoc(collection(db, chatCol, chatId, "messages"), { text: t, image: imageBase64 || null, sender: isAdmin ? "admin" : "user", senderName, uid: user.uid, pinned: false, createdAt: serverTimestamp() });
    // อัปเดต lastMsg + adminName (ใครตอบล่าสุด) + unread
    const chatUpdate = { lastMsg: imageBase64 ? "📷 รูปภาพ" : t, updatedAt: serverTimestamp(), [isAdmin ? "unreadUser" : "unreadAdmin"]: true };
    if (isAdmin) {
      chatUpdate.lastAdminName = senderName;
      // บันทึก role ของ admin เพื่อแสดง popup ต่างขนาด
      const role = userDoc?.role;
      chatUpdate.lastAdminRole = SUPER_ADMIN_EMAILS.includes(user.email) ? "superadmin" : role === "gameadmin" ? "gameadmin" : "support";
    }
    await setDoc(doc(db, chatCol, chatId), chatUpdate, { merge: true }).catch(() => { });
  };
  const togglePin = async m => {
    try {
      await updateDoc(doc(db, chatCol, chatId, "messages", m.id), { pinned: !m.pinned });
    } catch (e) { console.error("Pin error:", e); }
  };
  const delMsg = async m => {
    try {
      await deleteDoc(doc(db, chatCol, chatId, "messages", m.id));
    } catch (e) { console.error("Delete msg error:", e); alert("ลบไม่ได้: " + e.message); }
  };

  return <div style={{ display: "flex", flexDirection: "column", height: "100%" }}>
    {onClose && <div className="chat-header">
      <div><div className="modal-title" style={{ marginBottom: 2 }}>{title || "💬 แชท"}</div>{subtitle && <div style={{ fontSize: 12, color: "var(--tx3)" }}>{subtitle}</div>}</div>
      <button className="btn-ghost" style={{ padding: "5px 14px", fontSize: 12 }} onClick={onClose}>ปิด</button>
    </div>}
    {pinned.length > 0 && <div className="pinned-messages"><div className="pinned-title">📌 ข้อความปักหมุด</div>{pinned.map(m => <div key={m.id} className="pinned-msg"><span style={{ color: "var(--warn)", fontSize: 10 }}>{m.senderName}: </span>{m.text || "📷 รูปภาพ"}</div>)}</div>}
    <div className="chat-messages">
      {msgs.length === 0 && <div style={{ textAlign: "center", color: "var(--tx3)", fontSize: 13, padding: 24 }}>เริ่มต้นการสนทนา 👋</div>}
      {msgs.map(m => {
        const mine = isAdmin ? m.sender === "admin" : m.sender === "user";
        const profile = senderProfiles[m.uid];
        const displayName = mine ? "คุณ" : (profile?.displayName || m.senderName || "ผู้ใช้");
        const avatarUrl = !mine ? (profile?.avatarUrl || null) : null;
        return <div key={m.id} className={`chat-bubble-wrap ${mine ? "mine" : "theirs"}`}>
          <div className="bubble-name" style={{ display: "flex", alignItems: "center", gap: 5 }}>
            {!mine && avatarUrl && <img src={avatarUrl} alt="" style={{ width: 18, height: 18, borderRadius: "50%", objectFit: "cover" }} />}
            {!mine && !avatarUrl && <span style={{ fontSize: 14 }}>😊</span>}
            {displayName}
          </div>
          <div className={`bubble-row ${mine ? "mine" : "theirs"}`}>
            <div className="bubble-actions" style={{ order: mine ? 1 : 2 }}>
              {(isAdmin || m.uid === user.uid) && <>
                <button className="bubble-action-btn pin-btn" onClick={() => togglePin(m)} title={m.pinned ? "เอาออก" : "ปักหมุด"}>{m.pinned ? "📌" : "📍"}</button>
                <button className="bubble-action-btn del-btn" onClick={() => delMsg(m)} title="ลบข้อความ">🗑️</button>
              </>}
            </div>
            <div className={`bubble-text ${m.pinned ? "bubble-pinned" : ""}`} style={{ order: mine ? 2 : 1 }}>
              {m.image && <img src={m.image} alt="img" className="bubble-img" onClick={() => window.open(m.image)} />}
              {m.text && <div style={{ marginTop: m.image ? 6 : 0, whiteSpace: "pre-wrap" }}>{m.text}</div>}
            </div>
          </div>
          <div className="bubble-time">{fmtTime(m.createdAt)}</div>
        </div>;
      })}
      <div ref={bottomRef} />
    </div>
    <div className="chat-input-area">
      {imgPrev && <div className="chat-img-preview"><img src={imgPrev} alt="preview" /><button className="rm-btn" onClick={removeImg}>x</button></div>}
      <div className="chat-input-row">
        <button className="chat-attach-btn" onClick={() => document.getElementById(`imgPick_${chatId}`).click()}>📎</button>
        <input id={`imgPick_${chatId}`} type="file" accept="image/*" style={{ display: "none" }} onChange={pickImg} />
        <input className="chat-input" value={text} onChange={e => setText(e.target.value)} placeholder="พิมพ์ข้อความ..." onKeyDown={e => e.key === "Enter" && !e.shiftKey && send()} />
        <button className="btn-primary" style={{ padding: "10px 18px", whiteSpace: "nowrap" }} onClick={send}>ส่ง</button>
      </div>
    </div>
  </div>;
}

// ─── NOTIFICATION BELL ───────────────────────────────────────
function NotificationBell({ user, onClick }) {
  const [count, setCount] = useState(0);
  useEffect(() => {
    if (!user?.uid) return;
    // นับแชทที่มีข้อความใหม่ (unreadUser = true) ในทุก collection ของ user นี้
    const u1 = onSnapshot(query(collection(db, "chats"), where("uid", "==", user.uid), where("unreadUser", "==", true)), snap => {
      setCount(c => { const others = c - (window._notif_shop || 0); window._notif_shop = snap.size; return others + snap.size; });
    });
    const u2 = onSnapshot(query(collection(db, "topupgame_chats"), where("uid", "==", user.uid), where("unreadUser", "==", true)), snap => {
      setCount(c => { const others = c - (window._notif_game || 0); window._notif_game = snap.size; return others + snap.size; });
    });
    return () => { u1(); u2(); };
  }, [user?.uid]);
  return <button className={`notif-bell ${count > 0 ? "has-notif" : ""}`} onClick={onClick} title="กล่องข้อความ">
    🔔{count > 0 && <span className="notif-count">{count > 9 ? "9+" : count}</span>}
  </button>;
}

// ─── INBOX PAGE (ฝั่ง USER) ───────────────────────────────────
function InboxPage({ user, userDoc, onBack, onOpenChat, openContact }) {
  const [tab, setTab] = useState("chats");
  const [chats, setChats] = useState([]);
  const [gameChats, setGameChats] = useState([]);
  const [inboxOpenChat, setInboxOpenChat] = useState(null);
  const [orders, setOrders] = useState([]);
  const [gameReqs, setGameReqs] = useState([]);
  const [topupWallet, setTopupWallet] = useState([]);
  const [histFilter, setHistFilter] = useState("all");

  useEffect(() => {
    if (!user?.uid) return;
    const u1 = onSnapshot(
      query(collection(db, "chats"), where("uid", "==", user.uid)),
      snap => setChats(snap.docs.map(d => ({ id: d.id, ...d.data() })).filter(c => !c.deleted)),
      err => console.error("chats:", err.message)
    );
    const u2 = onSnapshot(
      query(collection(db, "topupgame_chats"), where("uid", "==", user.uid)),
      snap => setGameChats(snap.docs.map(d => ({ id: d.id, ...d.data() })).filter(c => !c.deleted)),
      err => console.error("gameChats:", err.message)
    );
    const u3 = onSnapshot(
      query(collection(db, "orders"), where("uid", "==", user.uid)),
      snap => setOrders(snap.docs.map(d => ({ id: d.id, ...d.data() })).sort((a, b) => (b.createdAt?.seconds || 0) - (a.createdAt?.seconds || 0))),
      err => console.error("orders:", err.message)
    );
    const u4 = onSnapshot(
      query(collection(db, "topupgame_requests"), where("uid", "==", user.uid)),
      snap => setGameReqs(snap.docs.map(d => ({ id: d.id, ...d.data() })).sort((a, b) => (b.createdAt?.seconds || 0) - (a.createdAt?.seconds || 0))),
      err => console.error("gameReqs:", err.message)
    );
    const u5 = onSnapshot(
      query(collection(db, "topups"), where("uid", "==", user.uid)),
      snap => setTopupWallet(snap.docs.map(d => ({ id: d.id, ...d.data() })).sort((a, b) => (b.createdAt?.seconds || 0) - (a.createdAt?.seconds || 0))),
      err => console.error("topups:", err.message)
    );
    return () => { u1(); u2(); u3(); u4(); u5(); };
  }, [user?.uid]);

  const deleteUserChat = async (c, chatCol) => {
    try {
      await setDoc(doc(db, chatCol, c.id), { deletedByUser: true }, { merge: true });
    } catch (e) { console.error("deleteUserChat:", e); }
  };
  const archiveUserChat = async (c, chatCol) => {
    try {
      await setDoc(doc(db, chatCol, c.id), { archivedByUser: !c.archivedByUser }, { merge: true });
    } catch (e) { console.error("archiveUserChat:", e); }
  };

  const allChats = [...chats.filter(c => !c.deletedByUser), ...gameChats.filter(c => !c.deletedByUser)].sort((a, b) => (b.updatedAt?.seconds || 0) - (a.updatedAt?.seconds || 0));
  const unread = allChats.filter(c => c.unreadUser).length;
  const allHistory = [
    ...orders.map(o => ({ ...o, _type: "order" })),
    ...gameReqs.map(r => ({ ...r, _type: "game" })),
    ...topupWallet.map(t => ({ ...t, _type: "wallet" })),
  ].sort((a, b) => (b.createdAt?.seconds || 0) - (a.createdAt?.seconds || 0));

  const histFiltered = histFilter === "all" ? allHistory : allHistory.filter(h => h._type === histFilter);
  const pendingCount = allHistory.filter(h =>
    (h._type === "order" && h.tradeStatus !== "done") ||
    (h._type !== "order" && h.status === "pending")
  ).length;

  const totalBuy = orders.reduce((s, o) => s + (o.price || 0), 0);
  const totalGame = gameReqs.filter(r => r.status === "approved").reduce((s, r) => s + (r.price || r.amount || 0), 0);
  const totalWallet = topupWallet.filter(t => t.status === "approved").reduce((s, t) => s + (t.amount || 0), 0);

  const sBadge = (h) => {
    if (h._type === "order") {
      if (h.tradeStatus === "done")
        return <span style={{ fontSize: 10, padding: "2px 8px", borderRadius: 20, background: "rgba(16,185,129,0.15)", color: "#10b981", fontWeight: 700 }}>✅ เทรดแล้ว</span>;
      return <span style={{ fontSize: 10, padding: "2px 8px", borderRadius: 20, background: "rgba(245,158,11,0.15)", color: "#f59e0b", fontWeight: 700 }}>⚙️ รอแอดมินเทรด</span>;
    }
    const s = h.status;
    if (!s || s === "completed" || s === "approved")
      return <span style={{ fontSize: 10, padding: "2px 8px", borderRadius: 20, background: "rgba(16,185,129,0.15)", color: "#10b981", fontWeight: 700 }}>✅ สำเร็จ</span>;
    if (s === "pending")
      return <span style={{ fontSize: 10, padding: "2px 8px", borderRadius: 20, background: "rgba(245,158,11,0.15)", color: "#f59e0b", fontWeight: 700 }}>⏳ รอดำเนินการ</span>;
    return <span style={{ fontSize: 10, padding: "2px 8px", borderRadius: 20, background: "rgba(239,68,68,0.15)", color: "#ef4444", fontWeight: 700 }}>❌ ไม่สำเร็จ</span>;
  };

  return (
    <div className="inbox-page">
      <div className="inbox-header">
        <button className="back-btn" onClick={onBack}>← กลับ</button>
        <div className="inbox-title">📬 กล่องข้อความ & ประวัติ</div>
      </div>

      <div className="inbox-tabs">
        <button className={`inbox-tab ${tab === "chats" ? "active" : ""}`} onClick={() => { setTab("chats"); setInboxOpenChat(null); }}>
          💬 แชท{unread > 0 && <span className="inbox-badge">{unread}</span>}
        </button>
        <button className={`inbox-tab ${tab === "queue" ? "active" : ""}`} onClick={() => setTab("queue")} style={{ position: "relative" }}>
          ⏳ คิวรอ{pendingCount > 0 && <span className="inbox-badge" style={{ background: "rgba(245,158,11,0.5)", color: "#fff" }}>{pendingCount}</span>}
        </button>
        <button className={`inbox-tab ${tab === "history" ? "active" : ""}`} onClick={() => setTab("history")}>
          📋 ประวัติ{allHistory.length > 0 && <span className="inbox-badge" style={{ background: "rgba(139,92,246,0.3)", color: "#c4b5fd" }}>{allHistory.length}</span>}
        </button>
      </div>

      {/* ─── แชท ─── */}
      {tab === "chats" && (
        inboxOpenChat ? (
          <div style={{ marginTop: 8 }}>
            <button className="back-btn" style={{ marginBottom: 12 }} onClick={() => setInboxOpenChat(null)}>← กลับ</button>
            <ChatRoom chatId={inboxOpenChat.chatId} chatCol={inboxOpenChat.chatCol}
              user={user} userDoc={userDoc} isAdmin={false}
              onClose={() => setInboxOpenChat(null)}
              title={`💬 ${inboxOpenChat.productName}`} subtitle="" />
          </div>
        ) : (
          <div className="inbox-chat-list">
            {allChats.length === 0 && (
              <div className="empty-state" style={{ paddingTop: 40 }}>
                <div style={{ fontSize: 48, marginBottom: 12 }}>💬</div>
                <div style={{ fontWeight: 700, color: "var(--tx)", marginBottom: 6 }}>ยังไม่มีแชท</div>
                <div style={{ fontSize: 12, color: "var(--tx3)", marginBottom: 16 }}>เริ่มต้นพูดคุยกับทีมงานได้เลย</div>
                {openContact && <button className="btn-primary" style={{ fontSize: 13, padding: "8px 20px" }} onClick={openContact}>💬 ติดต่อแอดมิน</button>}
              </div>
            )}
            {allChats.map(c => {
              const isGame = !!c.gameName;
              const chatCol = isGame ? "topupgame_chats" : "chats";
              const adminName = c.lastAdminName || "KEYSHOP Support";
              const chatTitle = isGame ? `🎮 เติม ${c.gameName}` : c.type === "topup" ? `💳 เติมเงิน ฿${c.amount?.toLocaleString()}` : c.type === "order" ? `🛒 ${c.productName || "ออร์เดอร์"}` : "💬 KEYSHOP Support";
              const icon = isGame ? "🎮" : c.type === "topup" ? "💳" : c.type === "order" ? "🛒" : "💬";
              return (
                <div key={c.id}
                  className={`inbox-chat-item ${c.unreadUser ? "unread" : ""}`}
                  onClick={() => setInboxOpenChat({ chatId: c.id, chatCol, productName: chatTitle })}>
                  <div className="inbox-chat-avatar" style={{
                    background: isGame ? "rgba(139,92,246,0.2)" : c.type === "topup" ? "rgba(245,158,11,0.15)" : c.type === "order" ? "rgba(168,85,247,0.15)" : "rgba(16,185,129,0.15)",
                    fontSize: 22, display: "flex", alignItems: "center", justifyContent: "center"
                  }}>{icon}</div>
                  <div className="inbox-chat-body">
                    <div className="inbox-chat-name">{chatTitle}</div>
                    {adminName && adminName !== "KEYSHOP Support" && (
                      <div style={{ fontSize: 10, color: "#a855f7", fontWeight: 700, marginBottom: 2 }}>
                        👤 รับผิดชอบโดย: {adminName}
                      </div>
                    )}
                    <div className="inbox-chat-last">{c.lastMsg?.slice(0, 50) || "..."}</div>
                  </div>
                  <div style={{ display: "flex", flexDirection: "column", alignItems: "flex-end", gap: 4, flexShrink: 0 }}>
                    <div className="inbox-chat-time">{fmtTime(c.updatedAt) || ""}</div>
                    {c.unreadUser && <span style={{ background: "#ef4444", color: "#fff", borderRadius: 99, fontSize: 10, fontWeight: 700, padding: "2px 8px" }}>● ใหม่</span>}
                    <div style={{ display: "flex", gap: 4, marginTop: 2 }} onClick={e => e.stopPropagation()}>
                      <button
                        onClick={e => { e.stopPropagation(); archiveUserChat(c, chatCol); }}
                        style={{ background: "rgba(139,92,246,0.15)", border: "1px solid rgba(139,92,246,0.3)", borderRadius: 6, color: "#a855f7", fontSize: 10, padding: "2px 7px", cursor: "pointer", fontFamily: "Kanit,sans-serif" }}
                        title={c.archivedByUser ? "เปิดใหม่" : "จัดเก็บ"}>
                        {c.archivedByUser ? "📂" : "📦"}
                      </button>
                      <button
                        onClick={e => { e.stopPropagation(); deleteUserChat(c, chatCol); }}
                        style={{ background: "rgba(239,68,68,0.12)", border: "1px solid rgba(239,68,68,0.3)", borderRadius: 6, color: "#ef4444", fontSize: 10, padding: "2px 7px", cursor: "pointer", fontFamily: "Kanit,sans-serif" }}
                        title="ลบออกจากรายการ">
                        🗑️
                      </button>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )
      )}

      {/* ─── คิวรอดำเนินการ ─── */}
      {tab === "queue" && (
        <div style={{ paddingBottom: 32 }}>
          {pendingCount === 0 ? (
            <div className="empty-state" style={{ paddingTop: 48 }}>
              <div style={{ fontSize: 52, marginBottom: 12 }}>✅</div>
              <div style={{ fontWeight: 700, color: "var(--tx)", marginBottom: 6 }}>ไม่มีรายการรอดำเนินการ</div>
              <div style={{ fontSize: 12, color: "var(--tx3)" }}>ทุกอย่างเรียบร้อยดี 🎉</div>
            </div>
          ) : (
            <div style={{ display: "flex", flexDirection: "column", gap: 12, padding: "12px 16px" }}>

              {/* ─ คิวซื้อเกม (รอเทรด) ─ */}
              {orders.filter(o => !o.tradeStatus || o.tradeStatus === "pending").map(o => (
                <div key={o.id} style={{ background: "var(--sf2)", borderRadius: 14, padding: "14px 16px", border: "1.5px solid rgba(245,158,11,0.45)" }}>
                  <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 10 }}>
                    <span style={{ fontSize: 20 }}>🛒</span>
                    <div style={{ flex: 1 }}>
                      <div style={{ fontWeight: 800, fontSize: 14, color: "var(--tx)" }}>{o.productName}</div>
                      <div style={{ fontSize: 11, color: "var(--tx3)" }}>ซื้อเกม</div>
                    </div>
                    <span style={{ fontSize: 11, padding: "3px 10px", borderRadius: 20, fontWeight: 700, background: "rgba(245,158,11,0.15)", color: "#f59e0b" }}>⚙️ รอแอดมินเทรด</span>
                  </div>
                  <div style={{ display: "grid", gridTemplateColumns: "auto 1fr", gap: "4px 10px", fontSize: 12 }}>
                    <span style={{ color: "var(--tx3)" }}>🔑 รหัส:</span><code style={{ background: "var(--sf3)", padding: "1px 6px", borderRadius: 5, color: "var(--p)", fontSize: 11 }}>{o.key}</code>
                    <span style={{ color: "var(--tx3)" }}>💰 ราคา:</span><span style={{ fontWeight: 700, color: "#a855f7" }}>฿{o.price?.toLocaleString()}</span>
                    <span style={{ color: "var(--tx3)" }}>📋 REF:</span><span style={{ fontSize: 11 }}>{o.ref}</span>
                    <span style={{ color: "var(--tx3)" }}>🗓 วันที่:</span><span style={{ fontSize: 11, color: "var(--tx3)" }}>{fmtDate(o.createdAt)}</span>
                  </div>
                </div>
              ))}

              {/* ─ คิวเติมเกม (รอ approve) ─ */}
              {gameReqs.filter(r => r.status === "pending").map(r => (
                <div key={r.id} style={{ background: "var(--sf2)", borderRadius: 14, padding: "14px 16px", border: "1.5px solid rgba(139,92,246,0.45)" }}>
                  <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 10 }}>
                    <span style={{ fontSize: 20 }}>🎮</span>
                    <div style={{ flex: 1 }}>
                      <div style={{ fontWeight: 800, fontSize: 14, color: "var(--tx)" }}>{r.gameName}</div>
                      <div style={{ fontSize: 11, color: "var(--tx3)" }}>{r.packageLabel}</div>
                    </div>
                    <span style={{ fontSize: 11, padding: "3px 10px", borderRadius: 20, fontWeight: 700, background: "rgba(139,92,246,0.15)", color: "#a855f7" }}>⏳ รอแอดมินอนุมัติ</span>
                  </div>
                  <div style={{ display: "grid", gridTemplateColumns: "auto 1fr", gap: "4px 10px", fontSize: 12 }}>
                    <span style={{ color: "var(--tx3)" }}>🆔 Game ID:</span><code style={{ background: "var(--sf3)", padding: "1px 6px", borderRadius: 5, color: "var(--p)", fontSize: 11 }}>{r.gameId}{r.server ? " | " + r.server : ""}</code>
                    <span style={{ color: "var(--tx3)" }}>💰 ราคา:</span><span style={{ fontWeight: 700, color: "#a855f7" }}>฿{(r.price || r.amount)?.toLocaleString()}</span>
                    <span style={{ color: "var(--tx3)" }}>📋 REF:</span><span style={{ fontSize: 11 }}>{r.ref}</span>
                    <span style={{ color: "var(--tx3)" }}>🗓 วันที่:</span><span style={{ fontSize: 11, color: "var(--tx3)" }}>{fmtDate(r.createdAt)}</span>
                  </div>
                </div>
              ))}

              {/* ─ คิวเติมเงิน (รอตรวจสลิป) ─ */}
              {topupWallet.filter(t => t.status === "pending").map(t => (
                <div key={t.id} style={{ background: "var(--sf2)", borderRadius: 14, padding: "14px 16px", border: "1.5px solid rgba(245,158,11,0.45)" }}>
                  <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 10 }}>
                    <span style={{ fontSize: 20 }}>💳</span>
                    <div style={{ flex: 1 }}>
                      <div style={{ fontWeight: 800, fontSize: 14, color: "var(--tx)" }}>เติมเงินกระเป๋า</div>
                      <div style={{ fontSize: 11, color: "var(--tx3)" }}>รอแอดมินตรวจสลิป</div>
                    </div>
                    <span style={{ fontSize: 11, padding: "3px 10px", borderRadius: 20, fontWeight: 700, background: "rgba(245,158,11,0.15)", color: "#f59e0b" }}>⏳ รอตรวจสลิป</span>
                  </div>
                  <div style={{ display: "grid", gridTemplateColumns: "auto 1fr", gap: "4px 10px", fontSize: 12 }}>
                    <span style={{ color: "var(--tx3)" }}>💰 จำนวน:</span><span style={{ fontWeight: 700, color: "#f59e0b" }}>฿{t.amount?.toLocaleString()}</span>
                    <span style={{ color: "var(--tx3)" }}>🗓 วันที่:</span><span style={{ fontSize: 11, color: "var(--tx3)" }}>{fmtDate(t.createdAt)}</span>
                  </div>
                  {t.slipImage && (
                    <div style={{ marginTop: 10 }}>
                      <img src={t.slipImage} alt="slip" onClick={() => window.open(t.slipImage)}
                        style={{ width: 72, height: 72, objectFit: "cover", borderRadius: 8, border: "1px solid var(--bdr2)", cursor: "zoom-in" }} />
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* ─── ประวัติ ─── */}
      {tab === "history" && (
        <div style={{ paddingBottom: 32 }}>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(3,1fr)", gap: 10, padding: "16px 16px 8px" }}>
            {[
              { label: "ซื้อเกม", icon: "🛒", val: `฿${totalBuy.toLocaleString()}`, sub: `${orders.length} รายการ`, color: "#a855f7" },
              { label: "เติมเกม", icon: "🎮", val: `฿${totalGame.toLocaleString()}`, sub: `${gameReqs.filter(r => r.status === "approved").length} รายการ`, color: "#10b981" },
              { label: "เติมเงิน", icon: "💳", val: `฿${totalWallet.toLocaleString()}`, sub: `${topupWallet.filter(t => t.status === "approved").length} รายการ`, color: "#f59e0b" },
            ].map(card => (
              <div key={card.label} style={{ background: "var(--sf2)", borderRadius: 12, padding: "12px 10px", textAlign: "center", border: "1px solid var(--bdr2)" }}>
                <div style={{ fontSize: 22, marginBottom: 4 }}>{card.icon}</div>
                <div style={{ fontSize: 11, color: "var(--tx3)", marginBottom: 2 }}>{card.label}</div>
                <div style={{ fontSize: 14, fontWeight: 800, color: card.color, fontFamily: "Rajdhani,sans-serif" }}>{card.val}</div>
                <div style={{ fontSize: 10, color: "var(--tx3)" }}>{card.sub}</div>
              </div>
            ))}
          </div>

          <div style={{ display: "flex", gap: 8, padding: "0 16px 12px", overflowX: "auto" }}>
            {[
              { key: "all", label: "ทั้งหมด", count: allHistory.length },
              { key: "order", label: "🛒 ซื้อเกม", count: orders.length },
              { key: "game", label: "🎮 เติมเกม", count: gameReqs.length },
              { key: "wallet", label: "💳 เติมเงิน", count: topupWallet.length },
            ].map(f => (
              <button key={f.key} onClick={() => setHistFilter(f.key)}
                style={{ flexShrink: 0, padding: "5px 14px", borderRadius: 20, fontSize: 12, fontWeight: 600, cursor: "pointer", border: "1.5px solid", transition: "all 0.2s", borderColor: histFilter === f.key ? "var(--p)" : "var(--bdr2)", background: histFilter === f.key ? "rgba(139,92,246,0.15)" : "var(--sf2)", color: histFilter === f.key ? "var(--p)" : "var(--tx2)" }}>
                {f.label} <span style={{ opacity: 0.6, fontSize: 10 }}>({f.count})</span>
              </button>
            ))}
          </div>

          {histFiltered.length === 0 && <div className="empty-state">ยังไม่มีประวัติ</div>}
          <div style={{ display: "flex", flexDirection: "column", gap: 10, padding: "0 16px" }}>
            {histFiltered.map(h => (
              <div key={h.id} style={{ background: "var(--sf2)", borderRadius: 14, padding: "14px 16px", border: "1px solid var(--bdr2)" }}>
                {h._type === "order" && <>
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", marginBottom: 8 }}>
                    <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                      <span style={{ fontSize: 22 }}>🛒</span>
                      <div>
                        <div style={{ fontWeight: 700, fontSize: 14, color: "var(--tx)" }}>{h.productName}</div>
                        <div style={{ fontSize: 10, color: "var(--tx3)" }}>ซื้อเกม</div>
                      </div>
                    </div>
                    {sBadge(h)}
                  </div>
                  <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 6, fontSize: 12 }}>
                    <span style={{ color: "var(--tx3)" }}>💰 ราคา</span><span style={{ fontWeight: 700, color: "#a855f7" }}>฿{h.price?.toLocaleString()}</span>
                    <span style={{ color: "var(--tx3)" }}>🔑 Key</span><code style={{ fontSize: 11, background: "var(--sf3)", padding: "1px 6px", borderRadius: 6 }}>{h.key}</code>
                    <span style={{ color: "var(--tx3)" }}>📋 Ref</span><span style={{ fontSize: 11 }}>{h.ref}</span>
                    <span style={{ color: "var(--tx3)" }}>🗓 วันที่</span><span style={{ fontSize: 11, color: "var(--tx3)" }}>{fmtDate(h.createdAt) || "—"}</span>
                  </div>
                  {h.tradeStatus === "done" && h.tradedAt && (
                    <div style={{ marginTop: 8, padding: "6px 10px", background: "rgba(16,185,129,0.1)", borderRadius: 8, fontSize: 11, color: "#10b981" }}>
                      ✅ เทรดเสร็จ {fmtDate(h.tradedAt) || ""} โดย {h.tradedBy || "Admin"}
                    </div>
                  )}
                </>}
                {h._type === "game" && <>
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", marginBottom: 8 }}>
                    <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                      <span style={{ fontSize: 22 }}>🎮</span>
                      <div>
                        <div style={{ fontWeight: 700, fontSize: 14, color: "var(--tx)" }}>{h.gameName}</div>
                        <div style={{ fontSize: 10, color: "var(--tx3)" }}>เติมเกม · {h.packageLabel}</div>
                      </div>
                    </div>
                    {sBadge(h)}
                  </div>
                  <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 6, fontSize: 12 }}>
                    <span style={{ color: "var(--tx3)" }}>💰 ราคา</span><span style={{ fontWeight: 700, color: "#10b981" }}>฿{(h.price || h.amount)?.toLocaleString()}</span>
                    <span style={{ color: "var(--tx3)" }}>🆔 Game ID</span><code style={{ fontSize: 11 }}>{h.gameId}{h.server ? " | " + h.server : ""}</code>
                    <span style={{ color: "var(--tx3)" }}>🗓 วันที่</span><span style={{ fontSize: 11, color: "var(--tx3)" }}>{fmtDate(h.createdAt) || "—"}</span>
                  </div>
                </>}
                {h._type === "wallet" && <>
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", marginBottom: 8 }}>
                    <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                      <span style={{ fontSize: 22 }}>💳</span>
                      <div>
                        <div style={{ fontWeight: 700, fontSize: 14, color: "var(--tx)" }}>เติมเงินเข้าระบบ</div>
                        <div style={{ fontSize: 10, color: "var(--tx3)" }}>ผ่าน {BANK_INFO.bank}</div>
                      </div>
                    </div>
                    {sBadge(h)}
                  </div>
                  <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 6, fontSize: 12 }}>
                    <span style={{ color: "var(--tx3)" }}>💰 จำนวน</span><span style={{ fontWeight: 700, color: "#f59e0b" }}>฿{h.amount?.toLocaleString()}</span>
                    <span style={{ color: "var(--tx3)" }}>🗓 วันที่</span><span style={{ fontSize: 11, color: "var(--tx3)" }}>{fmtDate(h.createdAt) || "—"}</span>
                  </div>
                  {h.status === "pending" && (
                    <div style={{ marginTop: 8, padding: "6px 10px", background: "rgba(245,158,11,0.08)", borderRadius: 8, fontSize: 11, color: "#f59e0b" }}>
                      ⏳ รอแอดมินตรวจสอบสลิป — เงินจะเข้าหลังอนุมัติ
                    </div>
                  )}
                  {h.status === "rejected" && (
                    <div style={{ marginTop: 8, padding: "6px 10px", background: "rgba(239,68,68,0.08)", borderRadius: 8, fontSize: 11, color: "#ef4444" }}>
                      ❌ สลิปไม่ผ่าน — ติดต่อทีมงานเพื่อตรวจสอบ
                    </div>
                  )}
                </>}
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

// ─── UNIVERSAL CHAT MODAL ─────────────────────────────────────
function UniversalChatModal({ user, userDoc, chatId, chatCol = "chats", productName, orderRef, gameKey, onClose }) {
  return <Overlay onClose={onClose} wide>
    <ChatRoom chatId={chatId} chatCol={chatCol} user={user} userDoc={userDoc} isAdmin={false} onClose={onClose}
      title={`💬 ${productName || "แชท"}`}
      subtitle={`${orderRef ? "📋 " + orderRef : ""}${gameKey ? " · 🔑 " + gameKey : ""}`} />
  </Overlay>;
}

// ─── CONTACT SUPPORT — เด้งเข้า chat โดยตรง ไม่มี modal ──────
function ContactAdminModal({ user, userDoc, onClose, onAdminSelected }) {
  const ran = React.useRef(false);
  useEffect(() => {
    if (ran.current) return;
    ran.current = true;

    const chatId = `support_${user.uid}`;

    // เปิดแชทได้เลยทันที — ไม่รอ Firestore
    if (onAdminSelected) onAdminSelected(chatId, "💬 KEYSHOP Support", null);
    onClose();

    // update Firestore ใน background (ไม่ await)
    const ref = doc(db, "chats", chatId);
    getDoc(ref).then(snap => {
      if (!snap.exists()) {
        setDoc(ref, {
          chatId, uid: user.uid,
          userName: userDoc?.displayName || user.email,
          email: user.email,
          type: "support", adminId: null,
          productName: "💬 KEYSHOP Support",
          userAvatarUrl: userDoc?.avatarUrl || "",
          orderRef: "", lastMsg: "เริ่มต้นการสนทนา",
          updatedAt: serverTimestamp(),
          unreadAdmin: true, unreadUser: false,
          archived: false, deleted: false
        }).then(() => addDoc(collection(db, "chats", chatId, "messages"), {
          text: "สวัสดีครับ! ยินดีต้อนรับสู่ KEYSHOP 🎮\nทีมงานจะตอบกลับเร็วที่สุดนะครับ\nมีอะไรให้ช่วยได้เลยครับ 😊",
          sender: "system", senderName: "KEYSHOP",
          uid: "system", pinned: false, image: null,
          createdAt: serverTimestamp()
        })).catch(console.error);
      } else {
        setDoc(ref, {
          unreadAdmin: true, updatedAt: serverTimestamp(),
          archived: false, deleted: false,
          userAvatarUrl: userDoc?.avatarUrl || ""
        }, { merge: true }).catch(console.error);
      }
    }).catch(console.error);
  }, []);
  return <div style={{ display: "none" }} />;
}
function OrderChatModal({ user, userDoc, chatId, productName, orderRef, gameKey, onClose }) {
  return <Overlay onClose={onClose} wide>
    <ChatRoom chatId={chatId} chatCol="chats" user={user} userDoc={userDoc} isAdmin={false} onClose={onClose}
      title="💬 แชทกับทีมงาน"
      subtitle={`${productName}${orderRef ? " · " + orderRef : ""}${gameKey ? " · 🔑 " + gameKey : ""}`} />
  </Overlay>;
}

function TopUpModal({ user, userDoc, onClose, showToast }) {
  const [amount, setAmount] = useState(null);
  const [custom, setCustom] = useState("");
  const [slip, setSlip] = useState(null);
  const [preview, setPreview] = useState(null);
  const [loading, setLoading] = useState(false);
  const [step, setStep] = useState(1); // 1=เลือกจำนวน 2=อัพสลิป 3=รอ admin
  const [topupId, setTopupId] = useState(null);       // id ของ topup doc ที่สร้างไป
  const [topupStatus, setTopupStatus] = useState("pending"); // real-time status
  const [payChannel, setPayChannel] = useState("bank"); // "bank" | "truemoney"
  const sel = amount || Number(custom) || 0;

  // Real-time subscribe เมื่ออยู่ใน step 3
  useEffect(() => {
    if (step !== 3 || !topupId) return;
    const unsub = onSnapshot(doc(db, "topups", topupId), snap => {
      if (snap.exists()) setTopupStatus(snap.data().status || "pending");
    });
    return unsub;
  }, [step, topupId]);

  const pickSlip = e => {
    const f = e.target.files[0]; if (!f) return;
    setSlip(f); const r = new FileReader(); r.onload = ev => setPreview(ev.target.result); r.readAsDataURL(f);
  };

  const submit = async () => {
    if (!slip) { showToast("กรุณาแนบสลิป", "error"); return; }
    if (sel < 20) { showToast("ขั้นต่ำ 20 บาท", "error"); return; }
    setLoading(true);
    try {
      const b64 = await toBase64(slip);
      // 1) บันทึก topup request — status: pending ไม่เพิ่มเงิน
      const topupRef = await addDoc(collection(db, "topups"), {
        uid: user.uid, email: user.email,
        userName: userDoc?.displayName || user.email,
        amount: sel, slipImage: b64,
        payChannel: payChannel,
        status: "pending", createdAt: serverTimestamp()
      });
      const newTopupId = topupRef.id;

      // 2) สร้าง chat แยกเฉพาะ topup นี้ (chatId = topup_{topupId})
      //    ทุก admin เห็นได้ ไม่ assign adminId
      const topupChatId = `topup_${newTopupId}`;
      const notifMsg = `💳 ส่งสลิปเติมเงิน ฿${sel.toLocaleString()}
กรุณาตรวจสอบสลิปและอนุมัติด้วยนะครับ 🙏
📋 TopupID: ${newTopupId}`;
      await setDoc(doc(db, "chats", topupChatId), {
        chatId: topupChatId, uid: user.uid,
        userName: userDoc?.displayName || user.email, email: user.email,
        type: "topup", productName: `เติมเงิน ฿${sel.toLocaleString()}`,
        topupId: newTopupId, amount: sel, orderRef: "",
        lastMsg: `ส่งสลิปเติมเงิน ฿${sel.toLocaleString()}`,
        updatedAt: serverTimestamp(), unreadAdmin: true, unreadUser: false,
        archived: false, deleted: false
      });
      await addDoc(collection(db, "chats", topupChatId, "messages"), {
        text: notifMsg, sender: "system", senderName: "KEYSHOP",
        uid: "system", pinned: false, image: b64, createdAt: serverTimestamp()
      });
      // อัปเดต topup doc ให้รู้ chatId
      await updateDoc(doc(db, "topups", newTopupId), { chatId: topupChatId });

      setTopupId(newTopupId);
      setTopupStatus("pending");
      setStep(3);
    } catch (e) { showToast("Error: " + e.message, "error"); }
    setLoading(false);
  };

  if (step === 3) {
    const statusColor = topupStatus === "approved" ? "#10b981" : topupStatus === "rejected" ? "#ef4444" : "#f59e0b";
    const statusIcon = topupStatus === "approved" ? "✅" : topupStatus === "rejected" ? "❌" : "⏳";
    const statusText = topupStatus === "approved" ? "เงินเข้าแล้ว! 🎉" : topupStatus === "rejected" ? "สลิปไม่ผ่าน" : "รอ Admin ตรวจสอบ";

    const timeline = [
      {
        icon: "📤", label: "ส่งสลิปเรียบร้อย",
        sub: "ระบบได้รับสลิปของคุณแล้ว",
        done: true, active: false
      },
      {
        icon: "🔍", label: "Admin กำลังตรวจสอบ",
        sub: topupStatus === "pending" ? "โดยปกติใช้เวลา 5–15 นาที" : topupStatus !== "pending" ? "ตรวจสอบเสร็จแล้ว" : "",
        done: topupStatus !== "pending", active: topupStatus === "pending"
      },
      ...(topupStatus !== "rejected" ? [{
        icon: "💰", label: "Admin อนุมัติ — เงินเข้ากระเป๋า",
        sub: topupStatus === "approved" ? `฿${sel.toLocaleString()} ถูกเพิ่มแล้ว` : "รอการอนุมัติ",
        done: topupStatus === "approved", active: false
      }] : [{
        icon: "❌", label: "สลิปไม่ผ่านการตรวจสอบ",
        sub: "ติดต่อทีมงานในกล่องข้อความ",
        done: true, active: false, isReject: true
      }])
    ];

    return <Overlay onClose={onClose}>
      <div className="modal-title">💳 สถานะการเติมเงิน</div>

      {/* Status Hero */}
      <div className="topup-status-hero" style={{
        background: topupStatus === "approved"
          ? "linear-gradient(135deg,rgba(16,185,129,0.12),rgba(16,185,129,0.05))"
          : topupStatus === "rejected"
            ? "linear-gradient(135deg,rgba(239,68,68,0.12),rgba(239,68,68,0.05))"
            : "linear-gradient(135deg,rgba(245,158,11,0.12),rgba(245,158,11,0.05))",
        border: `1.5px solid ${statusColor}40`,
        borderRadius: 16, padding: "18px", marginBottom: 16, textAlign: "center"
      }}>
        <div style={{ fontSize: 52, marginBottom: 8, lineHeight: 1 }}>{statusIcon}</div>
        <div style={{ fontSize: 18, fontWeight: 800, color: statusColor, marginBottom: 4 }}>{statusText}</div>
        <div style={{ fontSize: 20, fontWeight: 800, color: "#fff", fontFamily: "Rajdhani,sans-serif" }}>฿{sel.toLocaleString()}</div>
        {topupStatus === "pending" && (
          <div style={{ fontSize: 11, color: "#f59e0b", marginTop: 8, display: "flex", alignItems: "center", justifyContent: "center", gap: 5 }}>
            <span style={{ display: "inline-block", width: 6, height: 6, borderRadius: "50%", background: "#f59e0b", animation: "pulse 1.5s infinite" }} />
            อัปเดตอัตโนมัติ — ไม่ต้องรีเฟรช
          </div>
        )}
      </div>

      {/* Timeline */}
      <div className="topup-timeline">
        {timeline.map((s, i) => (
          <div key={i} className={`tl-step ${s.done ? (s.isReject ? "tl-reject" : "tl-done") : s.active ? "tl-active" : "tl-pending"}`}>
            <div className="tl-connector" style={{ opacity: i === 0 ? 0 : 1 }} />
            <div className="tl-dot">
              {s.done ? (s.isReject ? "✕" : "✓") : s.active ? "" : String(i + 1)}
            </div>
            <div className="tl-content">
              <div className="tl-label">{s.label}</div>
              {s.sub && <div className="tl-sub">{s.sub}</div>}
              {s.active && (
                <div className="tl-loading">
                  <span /><span /><span />
                </div>
              )}
            </div>
          </div>
        ))}
      </div>

      {topupStatus === "rejected" && (
        <div style={{ background: "rgba(239,68,68,0.08)", border: "1px solid rgba(239,68,68,0.3)", borderRadius: 10, padding: "12px 14px", marginBottom: 12, fontSize: 12, color: "#ef4444", lineHeight: 1.6 }}>
          ⚠️ สาเหตุที่พบบ่อย: สลิปไม่ชัด / ยอดไม่ตรง / สลิปซ้ำ<br />
          📩 ติดต่อทีมงานในกล่องข้อความเพื่อตรวจสอบเพิ่มเติม
        </div>
      )}

      <button className="btn-primary btn-full" style={{ marginTop: 4 }} onClick={onClose}>
        {topupStatus === "approved" ? "✅ ยอดเงินเข้าแล้ว — ปิด" : topupStatus === "rejected" ? "ติดต่อทีมงาน" : "ปิด (แจ้งเตือนอัตโนมัติ)"}
      </button>
    </Overlay>;
  }

  return <Overlay onClose={onClose}>
    <div className="modal-title">💳 เติมเงิน</div>
    {step === 1 ? (<>
      <label style={{ display: "block", fontSize: 12, color: "var(--tx2)", marginBottom: 8, fontWeight: 600 }}>เลือกจำนวน</label>
      <div className="amount-grid">{TOP_AMOUNTS.map(a => <button key={a} className={`amount-btn ${amount === a ? "active" : ""}`} onClick={() => { setAmount(a); setCustom(""); }}>฿{a}</button>)}</div>
      <div className="form-group"><label>หรือกรอกเอง (บาท)</label><input type="number" value={custom} onChange={e => { setCustom(e.target.value); setAmount(null); }} placeholder="เช่น 300" /></div>

      <div style={{ fontSize: 12, color: "var(--tx2)", fontWeight: 700, marginBottom: 8, marginTop: 4 }}>💳 เลือกช่องทางชำระเงิน</div>
      <div style={{ display: "flex", flexDirection: "column", gap: 10, marginBottom: 14 }}>
        {/* ─ โอนธนาคาร ─ */}
        <div onClick={() => setPayChannel("bank")} style={{ borderRadius: 14, padding: "14px 16px", cursor: "pointer", border: `2px solid ${payChannel === "bank" ? "#a855f7" : "rgba(255,255,255,0.1)"}`, background: payChannel === "bank" ? "rgba(168,85,247,0.10)" : "rgba(255,255,255,0.03)", transition: "all 0.2s" }}>
          <div style={{ display: "flex", alignItems: "center", gap: 12, marginBottom: 10 }}>
            <div style={{ width: 40, height: 40, borderRadius: 12, background: payChannel === "bank" ? "rgba(168,85,247,0.2)" : "rgba(255,255,255,0.07)", display: "flex", alignItems: "center", justifyContent: "center", fontSize: 20, flexShrink: 0 }}>🏦</div>
            <div style={{ flex: 1 }}>
              <div style={{ fontWeight: 800, fontSize: 14, color: payChannel === "bank" ? "#a855f7" : "var(--tx)" }}>โอนธนาคาร</div>
              <div style={{ fontSize: 11, color: "var(--tx3)" }}>โอนเงินตรงเข้าบัญชี</div>
            </div>
            <div style={{ width: 20, height: 20, borderRadius: "50%", border: `2px solid ${payChannel === "bank" ? "#a855f7" : "rgba(255,255,255,0.2)"}`, display: "flex", alignItems: "center", justifyContent: "center" }}>
              {payChannel === "bank" && <div style={{ width: 10, height: 10, borderRadius: "50%", background: "#a855f7" }} />}
            </div>
          </div>
          <div style={{ background: "rgba(168,85,247,0.08)", borderRadius: 10, padding: "10px 14px", border: "1px solid rgba(168,85,247,0.2)" }}>
            <div style={{ fontSize: 11, color: "var(--tx3)", marginBottom: 3 }}>โอนเงินมาที่</div>
            <div style={{ fontWeight: 800, color: "#a855f7", fontSize: 14 }}>{BANK_INFO.bank || "—"}</div>
            <div style={{ fontWeight: 900, fontSize: 22, letterSpacing: 3, color: "var(--tx)", fontFamily: "Rajdhani,sans-serif", margin: "4px 0" }}>{BANK_INFO.account || "—"}</div>
            <div style={{ fontSize: 13, color: "var(--tx2)" }}>{BANK_INFO.name || "—"}</div>
          </div>
        </div>

        {/* ─ TrueMoney ─ */}
        <div onClick={() => setPayChannel("truemoney")} style={{ borderRadius: 14, padding: "14px 16px", cursor: "pointer", border: `2px solid ${payChannel === "truemoney" ? "#f97316" : "rgba(255,255,255,0.1)"}`, background: payChannel === "truemoney" ? "rgba(249,115,22,0.10)" : "rgba(255,255,255,0.03)", transition: "all 0.2s" }}>
          <div style={{ display: "flex", alignItems: "center", gap: 12, marginBottom: 10 }}>
            <div style={{ width: 40, height: 40, borderRadius: 12, background: payChannel === "truemoney" ? "rgba(249,115,22,0.2)" : "rgba(255,255,255,0.07)", display: "flex", alignItems: "center", justifyContent: "center", fontSize: 22, flexShrink: 0 }}>🔴</div>
            <div style={{ flex: 1 }}>
              <div style={{ fontWeight: 800, fontSize: 14, color: payChannel === "truemoney" ? "#f97316" : "var(--tx)" }}>TrueMoney Wallet</div>
              <div style={{ fontSize: 11, color: "var(--tx3)" }}>ส่งผ่าน App TrueMoney</div>
            </div>
            <div style={{ width: 20, height: 20, borderRadius: "50%", border: `2px solid ${payChannel === "truemoney" ? "#f97316" : "rgba(255,255,255,0.2)"}`, display: "flex", alignItems: "center", justifyContent: "center" }}>
              {payChannel === "truemoney" && <div style={{ width: 10, height: 10, borderRadius: "50%", background: "#f97316" }} />}
            </div>
          </div>
          <div style={{ background: "rgba(249,115,22,0.08)", borderRadius: 10, padding: "10px 14px", border: "1px solid rgba(249,115,22,0.2)" }}>
            <div style={{ fontSize: 11, color: "var(--tx3)", marginBottom: 3 }}>ส่งเงินมาที่</div>
            <div style={{ fontWeight: 800, color: "#f97316", fontSize: 14 }}>TrueMoney Wallet</div>
            <div style={{ fontWeight: 900, fontSize: 22, letterSpacing: 3, color: "var(--tx)", fontFamily: "Rajdhani,sans-serif", margin: "4px 0" }}>{TRUEMONEY_INFO.phone || "ยังไม่ได้ตั้งค่าเบอร์"}</div>
            <div style={{ fontSize: 13, color: "var(--tx2)" }}>{TRUEMONEY_INFO.name || ""}</div>
            <div style={{ fontSize: 11, color: "#f97316", marginTop: 4 }}>📌 โอนแล้วกดถัดไปเพื่อแนบสลิป</div>
          </div>
        </div>
      </div>

      <button className="btn-primary btn-full"
        style={{ background: payChannel === "truemoney" ? "linear-gradient(135deg,#c2410c,#f97316)" : undefined }}
        onClick={() => sel >= 20 ? setStep(2) : showToast("กรุณาเลือกจำนวน", "error")}>
        {payChannel === "truemoney" ? "🔴" : "🏦"} ถัดไป — แนบสลิป →
      </button>
    </>) : (<>
      <div style={{ display: "flex", alignItems: "center", gap: 10, background: payChannel === "truemoney" ? "rgba(249,115,22,0.1)" : "rgba(139,92,246,0.1)", border: `1.5px solid ${payChannel === "truemoney" ? "rgba(249,115,22,0.4)" : "rgba(139,92,246,0.3)"}`, borderRadius: 12, padding: "12px 14px", marginBottom: 12 }}>
        <span style={{ fontSize: 24 }}>{payChannel === "truemoney" ? "🔴" : "🏦"}</span>
        <div style={{ flex: 1 }}>
          <div style={{ fontWeight: 800, fontSize: 13, color: payChannel === "truemoney" ? "#f97316" : "#a855f7" }}>{payChannel === "truemoney" ? "TrueMoney Wallet" : `โอนธนาคาร — ${BANK_INFO.bank}`}</div>
          <div style={{ fontSize: 12, color: "var(--tx2)" }}>{payChannel === "truemoney" ? `เบอร์: ${TRUEMONEY_INFO.phone}` : `เลขบัญชี: ${BANK_INFO.account} · ${BANK_INFO.name}`}</div>
        </div>
        <div style={{ fontWeight: 900, fontSize: 18, color: "var(--p)", fontFamily: "Rajdhani,sans-serif" }}>฿{sel.toLocaleString()}</div>
      </div>
      <div style={{ fontSize: 12, color: "var(--tx3)", marginBottom: 12, padding: "10px 14px", background: "rgba(245,158,11,0.10)", borderRadius: 10, border: "1.5px solid rgba(245,158,11,0.35)" }}>
        <div style={{ fontWeight: 700, color: "#f59e0b", marginBottom: 4 }}>⚠️ ขั้นตอนหลังส่งสลิป</div>
        <div>1. ระบบรับสลิปและแจ้ง Admin ทันที</div>
        <div>2. Admin ตรวจสอบสลิปและอนุมัติ (ปกติ 5–15 นาที)</div>
        <div>3. ยอดเงินเข้าอัตโนมัติหลังอนุมัติ</div>
      </div>
      <div className="form-group"><label>แนบสลิปการโอน *</label>
        <div className="slip-upload" onClick={() => !loading && document.getElementById("slipFile").click()}>
          {preview ? <img src={preview} alt="slip" className="slip-preview" /> : <><div style={{ fontSize: 32 }}>📎</div><div className="slip-placeholder">คลิกเพื่อแนบสลิป (JPG/PNG)</div></>}
          <input id="slipFile" type="file" accept="image/*" style={{ display: "none" }} onChange={pickSlip} />
        </div>
      </div>
      <div className="modal-actions">
        <button className="btn-ghost" onClick={() => setStep(1)} disabled={loading}>← ย้อนกลับ</button>
        <button className="btn-primary" onClick={submit} disabled={loading || !slip}>{loading ? "⏳ กำลังส่ง..." : "📤 ส่งสลิปให้ Admin ตรวจสอบ"}</button>
      </div>
    </>)}
  </Overlay>;
}

function BuyModal({ product, user, userDoc, onClose, showToast, onOpenChat }) {
  const [loading, setLoading] = useState(false);
  const balance = Number(userDoc?.balance || 0); const ok = balance >= product.price;
  const buy = async () => {
    if (!ok) { showToast("ยอดเงินไม่พอ", "error"); return; } setLoading(true);
    try {
      const key = mkKey(product.category); const ref = mkRef();
      await addDoc(collection(db, "orders"), { productId: product.id, productName: product.name, category: product.category, price: product.price, uid: user.uid, buyerName: userDoc?.displayName || user.email, buyerEmail: user.email, key, ref, status: "completed", createdAt: serverTimestamp() });
      await updateDoc(doc(db, "products", product.id), { stock: product.stock - 1 });
      const uRef = doc(db, "users", user.uid); const uSnap = await getDoc(uRef);
      if (uSnap.exists()) await updateDoc(uRef, { balance: Number(uSnap.data().balance || 0) - Number(product.price) });
      // สร้าง chat เฉพาะสำหรับ order นี้ (order_{ref}) ไม่ใช้ support_{uid} เพื่อไม่ conflict
      const orderChatId = `order_${ref}`;
      const chatRef = doc(db, "chats", orderChatId);
      const msgText = `🛒 สั่งซื้อ "${product.name}" สำเร็จ!\n📋 เลขอ้างอิง: ${ref}\n🔑 รหัสเกม: ${key}\n💰 ราคา: ฿${product.price.toLocaleString()}\n\nมีปัญหาหรือต้องการช่วยเหลือแจ้งได้เลยครับ 😊`;
      await setDoc(chatRef, { chatId: orderChatId, uid: user.uid, userName: userDoc?.displayName || user.email, email: user.email, type: "order", productName: product.name, orderRef: ref, lastMsg: "สั่งซื้อสำเร็จ", updatedAt: serverTimestamp(), unreadAdmin: true, unreadUser: false, archived: false, deleted: false });
      await addDoc(collection(db, "chats", orderChatId, "messages"), { text: msgText, sender: "system", senderName: "KEYSHOP", uid: "system", pinned: true, image: null, createdAt: serverTimestamp() });
      showToast(`🎮 ซื้อ "${product.name}" สำเร็จ!`); onClose();
      setTimeout(() => onOpenChat({ chatId: orderChatId, productName: product.name, orderRef: ref, gameKey: key }), 400);
    } catch (e) { showToast("Error: " + e.message, "error"); console.error(e); }
    setLoading(false);
  };
  return <Overlay onClose={onClose}>
    <div className="modal-title">{product.name}</div>
    <div style={{ fontSize: 14, color: "var(--tx2)", marginBottom: 14 }}>ราคา <span style={{ fontSize: 22, fontWeight: 800, color: "var(--p)", fontFamily: "Rajdhani,sans-serif" }}>฿{product.price?.toLocaleString()}</span></div>
    <div className={`balance-display ${ok ? "ok" : "low"}`}>💰 ยอดเงินของคุณ: <strong>฿{balance.toLocaleString()}</strong>{!ok && <div className="balance-warn">⚠️ ยอดไม่พอ กรุณาเติมเงินก่อน</div>}</div>
    <div className="modal-actions"><button className="btn-primary" onClick={buy} disabled={loading || !ok}>{loading ? "⏳ กำลังดำเนินการ..." : ok ? "✅ ยืนยันซื้อ" : "💳 ยอดไม่พอ"}</button><button className="btn-ghost" onClick={onClose}>ยกเลิก</button></div>
  </Overlay>;
}

function MyOrdersModal({ user, onClose, onOpenChat }) {
  const [orders, setOrders] = useState([]); const [loading, setLoading] = useState(true);
  useEffect(() => {
    const unsub = onSnapshot(query(collection(db, "orders"), where("uid", "==", user.uid)), snap => { setOrders(snap.docs.map(d => ({ id: d.id, ...d.data() }))); setLoading(false); });
    return unsub;
  }, [user]);
  return <Overlay onClose={onClose} wide>
    <div className="modal-title">🧾 ประวัติการซื้อ ({orders.length} รายการ)</div>
    {loading ? <div style={{ textAlign: "center", padding: 24, color: "var(--tx3)" }}>⏳ กำลังโหลด...</div>
      : orders.length === 0 ? <div style={{ textAlign: "center", padding: 24, color: "var(--tx3)" }}>ยังไม่มีประวัติการซื้อ</div>
        : <div className="orders-list">{orders.map(o => <div key={o.id} className="order-item">
          <div className="order-name">{GICONS[o.category] || "🎮"} {o.productName}</div>
          <div className="order-key">🔑 {o.key}</div>
          <div className="order-ref">📋 เลขอ้างอิง: {o.ref}</div>
          <div className="order-date">🗓 {fmtDate(o.createdAt) || "—"}</div>
          <div className="order-footer">
            <span className="price-cell" style={{ fontSize: 16 }}>฿{o.price?.toLocaleString()}</span>
            <button className="btn-chat-sm" onClick={() => { onClose(); onOpenChat({ chatId: `support_${user.uid}`, productName: o.productName, orderRef: o.ref, gameKey: o.key }); }}>💬 แชท</button>
          </div>
        </div>)}</div>}
  </Overlay>;
}

function ProfileModal({ user, userDoc, onClose, showToast }) {
  const [name, setName] = useState(userDoc?.displayName || ""); const [bio, setBio] = useState(userDoc?.bio || "");
  const [avatarPrev, setAvatarPrev] = useState(userDoc?.avatarUrl || null); const [avatarFile, setAvatarFile] = useState(null); const [loading, setLoading] = useState(false);
  const pickAvatar = e => { const f = e.target.files[0]; if (!f) return; setAvatarFile(f); const r = new FileReader(); r.onload = ev => setAvatarPrev(ev.target.result); r.readAsDataURL(f); };
  const save = async () => {
    if (!name.trim()) { showToast("กรุณากรอกชื่อ", "error"); return; }
    setLoading(true);
    try {
      let avatarUrl = userDoc?.avatarUrl || "";
      if (avatarFile) avatarUrl = await toBase64(avatarFile);
      await setDoc(doc(db, "users", user.uid), { displayName: name.trim(), bio: bio.trim(), avatarUrl }, { merge: true });
      showToast("✅ อัปเดตโปรไฟล์แล้ว"); onClose();
    } catch (e) { showToast("Error: " + e.message, "error"); console.error("Profile save error:", e); }
    setLoading(false);
  };
  return <Overlay onClose={onClose}>
    <div className="modal-title">👤 แก้ไขโปรไฟล์</div>
    <div className="profile-avatar-wrap">
      {avatarPrev ? <img src={avatarPrev} alt="avatar" className="profile-avatar" onClick={() => document.getElementById("avatarPick").click()} />
        : <div className="profile-avatar-placeholder" onClick={() => document.getElementById("avatarPick").click()}>😊</div>}
      <div className="profile-upload-hint" onClick={() => document.getElementById("avatarPick").click()}>📷 คลิกเพื่อเปลี่ยนรูปโปรไฟล์</div>
      <input id="avatarPick" type="file" accept="image/*" style={{ display: "none" }} onChange={pickAvatar} />
    </div>
    <div className="form-group"><label>ชื่อที่แสดง</label><input value={name} onChange={e => setName(e.target.value)} placeholder="ชื่อเล่น" /></div>
    <div className="form-group"><label>แนะนำตัวเอง</label><textarea value={bio} onChange={e => setBio(e.target.value)} placeholder="เช่น เป็นนักเล่นเกมตัวยง..." rows={3} style={{ resize: "vertical" }} /></div>
    <div className="modal-actions"><button className="btn-primary" onClick={save} disabled={loading}>{loading ? "⏳ กำลังบันทึก..." : "💾 บันทึก"}</button><button className="btn-ghost" onClick={onClose}>ยกเลิก</button></div>
  </Overlay>;
}

// ─── TOPUP GAME PAGE — PureGame Style ───────────────────────
// เกมและแพ็คเกจทั้งหมดมาจาก Firestore (topupgame_packages) ที่แอดมินเพิ่มเอง

function TopupGamePage({ user, userDoc, showToast, onBack }) {
  const [step, setStep] = useState(1); // 1=เลือกเกม 2=เลือกแพ็ค 3=กรอก ID 4=preview 5=success 6=ประวัติ
  const [games, setGames] = useState([]);
  const [gamesLoading, setGamesLoading] = useState(true);
  const [selectedGame, setSelectedGame] = useState(null);
  const [selectedPack, setSelectedPack] = useState(null);
  const [gameId, setGameId] = useState(""); const [server, setServer] = useState("");
  const [note, setNote] = useState(""); const [loading, setLoading] = useState(false);
  const [orderResult, setOrderResult] = useState(null);
  const [balance, setBalance] = useState(Number(userDoc?.balance || 0));
  const [myOrders, setMyOrders] = useState([]);
  // ── REVIEW SYSTEM (ปิดไว้ชั่วคราว) ──────────────────────────
  // const [reviewModal, setReviewModal] = useState(null);
  // const [reviewRating, setReviewRating] = useState(5);
  // const [reviewText, setReviewText] = useState("");
  // const [reviewLoading, setReviewLoading] = useState(false);

  useEffect(() => {
    if (!user?.uid) return;
    const u1 = onSnapshot(doc(db, "users", user.uid), snap => { if (snap.exists()) setBalance(Number(snap.data().balance || 0)); });
    const u2 = onSnapshot(collection(db, "topupgame_packages"), snap => {
      const pkgs = snap.docs.map(d => ({ id: d.id, ...d.data() })).sort((a, b) => (a.order || 0) - (b.order || 0));
      setGames(pkgs);
      setGamesLoading(false);
    });
    const u3 = onSnapshot(query(collection(db, "topupgame_requests"), where("uid", "==", user.uid)), snap => setMyOrders(snap.docs.map(d => ({ id: d.id, ...d.data() }))));
    return () => { u1(); u2(); u3(); };
  }, [user?.uid]);

  const submit = async () => {
    setLoading(true);
    try {
      const uSnap = await getDoc(doc(db, "users", user.uid));
      const freshBalance = uSnap.exists() ? (uSnap.data().balance || 0) : 0;
      if (selectedPack.price > freshBalance) { showToast(`ยอดเงินไม่พอ`, "error"); setLoading(false); return; }
      const ref = mkRef(); const chatId = `topupgame_${user.uid}_${Date.now()}`;
      // ⛔ ไม่ตัดเงินทันที — รอ admin อนุมัติก่อน (status: pending)
      await addDoc(collection(db, "topupgame_requests"), { uid: user.uid, email: user.email, userName: userDoc?.displayName || user.email, game: selectedGame.id, gameName: selectedGame.name, packageId: selectedPack.id, packageLabel: selectedPack.label, packageAmount: selectedPack.amount, price: selectedPack.price, gameId: gameId.trim(), server: server.trim(), note: note.trim(), ref, autoTopup: selectedGame.autoTopup || false, status: "pending", chatId, /* reviewed: false, */ createdAt: serverTimestamp() });
      await setDoc(doc(db, "topupgame_chats", chatId), { chatId, uid: user.uid, userName: userDoc?.displayName || user.email, email: user.email, type: "topupgame", gameName: selectedGame.name, gameId: gameId.trim(), packageLabel: selectedPack.label, amount: selectedPack.price, ref, lastMsg: "ส่งคำขอเติมเกม", updatedAt: serverTimestamp(), unreadAdmin: true, unreadUser: false, archived: false, deleted: false });
      await addDoc(collection(db, "topupgame_chats", chatId, "messages"), { text: `📤 ส่งคำขอเติมเกม "${selectedGame.name}" แล้ว!\n🎮 Game: ${selectedGame.name}\n📦 แพ็คเกจ: ${selectedPack.label}\n🆔 ID: ${gameId}${server ? "\n🌐 Server: " + server : ""}\n💰 ราคา: ฿${selectedPack.price}\n📋 เลขอ้างอิง: ${ref}\n\n⏳ รอ Admin ตรวจสอบและอนุมัติ — เงินจะถูกหักหลัง Admin อนุมัติเท่านั้น 😊`, sender: "system", senderName: "KEYSHOP", uid: "system", pinned: false, image: null, createdAt: serverTimestamp() });
      setOrderResult({ ref, chatId }); setStep(5); showToast("📤 ส่งคำขอสำเร็จ! รอ Admin อนุมัติ");
    } catch (e) { showToast("Error: " + e.message, "error"); }
    setLoading(false);
  };

  // ── submitReview (ปิดไว้ชั่วคราว) ───────────────────────────
  // const submitReview = async () => {
  //   if (!reviewModal) return;
  //   setReviewLoading(true);
  //   try {
  //     await addDoc(collection(db, "topupgame_reviews"), { orderId: reviewModal.id, uid: user.uid, userName: userDoc?.displayName || user.email, gameName: reviewModal.gameName, packageLabel: reviewModal.packageLabel, rating: reviewRating, comment: reviewText.trim(), createdAt: serverTimestamp() });
  //     await updateDoc(doc(db, "topupgame_requests", reviewModal.id), { reviewed: true });
  //     showToast("⭐ ขอบคุณสำหรับรีวิว!"); setReviewModal(null); setReviewText(""); setReviewRating(5);
  //   } catch (e) { showToast("Error: " + e.message, "error"); }
  //   setReviewLoading(false);
  // };

  const reset = () => { setStep(1); setSelectedGame(null); setSelectedPack(null); setGameId(""); setServer(""); setNote(""); setOrderResult(null); };

  const getStatusInfo = (status) => {
    if (status === "pending") return { label: "⏳ รอดำเนินการ", color: "#f59e0b", bg: "rgba(245,158,11,0.12)" };
    if (status === "approved") return { label: "✅ เสร็จสิ้น", color: "#10b981", bg: "rgba(16,185,129,0.12)" };
    if (status === "rejected") return { label: "❌ ยกเลิก", color: "#ef4444", bg: "rgba(239,68,68,0.12)" };
    return { label: status, color: "var(--tx3)", bg: "var(--sf2)" };
  };

  // ── Step 5: สำเร็จ ─────────────────────────────────────────
  if (step === 5) return <div className="topup-game-page">
    <button className="back-btn" onClick={onBack}>← กลับหน้าหลัก</button>
    <div className="tg-success">
      <div className="tg-success-icon">⏳</div>
      <div className="tg-success-title">ส่งคำขอแล้ว รอ Admin อนุมัติ</div>
      <div className="tg-success-ref">📋 เลขอ้างอิง: <strong>{orderResult?.ref}</strong></div>
      <div style={{ background: "rgba(245,158,11,0.1)", border: "1px solid rgba(245,158,11,0.3)", borderRadius: 12, padding: "12px 16px", margin: "12px 0", fontSize: 13, color: "#f59e0b", lineHeight: 1.6 }}>
        ⚠️ เงินยังไม่ถูกหัก<br />Admin จะตรวจสอบและอนุมัติภายใน 15-30 นาที<br />เงินจะถูกหักเมื่อ Admin กด ✅ อนุมัติเท่านั้น
      </div>
      <div style={{ display: "flex", gap: 10, justifyContent: "center", flexWrap: "wrap", marginTop: 20 }}>
        <button className="btn-primary" onClick={reset}>🎮 เติมเกมอีกครั้ง</button>
        <button className="btn-ghost" onClick={() => setStep(6)}>📋 ดูประวัติ</button>
        <button className="btn-ghost" onClick={onBack}>🏪 หน้าหลัก</button>
      </div>
    </div>
  </div>;

  // ── Step 4: Preview ─────────────────────────────────────────
  if (step === 4) return <div className="topup-game-page">
    <button className="back-btn" onClick={() => setStep(3)}>← ย้อนกลับ</button>
    <div className="tg-confirm-box">
      <div className="tg-confirm-title">🔍 ตรวจสอบข้อมูล</div>
      <div className="tg-confirm-game">
        {selectedGame.image && <img src={selectedGame.image} alt={selectedGame.name} style={{ width: 48, height: 48, objectFit: "cover", borderRadius: 8 }} onError={e => e.target.style.display = "none"} />}
        <div><div style={{ fontWeight: 700, fontSize: 16 }}>{selectedGame.icon} {selectedGame.name}</div><div style={{ color: "var(--tx3)", fontSize: 13 }}>{selectedPack.label}</div></div>
      </div>
      <div className="tg-confirm-rows">
        <div className="tg-confirm-row"><span>แพ็คเกจ</span><strong>{selectedPack.label}</strong></div>
        <div className="tg-confirm-row"><span>{selectedGame.idLabel}</span><code style={{ background: "var(--sf3)", padding: "2px 8px", borderRadius: 6, color: "var(--p)" }}>{gameId}</code></div>
        {server && <div className="tg-confirm-row"><span>Server</span><code style={{ background: "var(--sf3)", padding: "2px 8px", borderRadius: 6 }}>{server}</code></div>}
        {note && <div className="tg-confirm-row"><span>หมายเหตุ</span><span style={{ color: "var(--tx2)" }}>{note}</span></div>}
        <div className="tg-confirm-row" style={{ borderTop: "1px solid var(--bdr2)", paddingTop: 10, marginTop: 4 }}><span>ราคา</span><strong className="price-cell" style={{ fontSize: 18 }}>฿{selectedPack.price.toLocaleString()}</strong></div>
        <div className="tg-confirm-row"><span>ยอดคงเหลือหลังหัก</span><span style={{ color: balance - selectedPack.price < 0 ? "var(--err)" : "var(--ok)", fontWeight: 700 }}>฿{(balance - selectedPack.price).toLocaleString()}</span></div>
        <div className="tg-confirm-row"><span>วิธีเติม</span><span>{selectedGame.autoTopup ? "🤖 อัตโนมัติ" : "👨‍💻 แอดมินเติมให้"}</span></div>
      </div>
      <div style={{ background: "rgba(245,158,11,0.08)", border: "1px solid rgba(245,158,11,0.2)", borderRadius: 10, padding: "10px 14px", marginTop: 14, fontSize: 12, color: "#f59e0b", lineHeight: 1.6 }}>
        ⚠️ กรุณาตรวจสอบ ID ให้ถูกต้องก่อนยืนยัน<br />💡 เงินจะถูกหักหลัง Admin ตรวจสอบและ ✅ อนุมัติแล้วเท่านั้น
      </div>
      <button className="btn-primary btn-full" style={{ marginTop: 16 }} onClick={submit} disabled={loading || selectedPack.price > balance}>
        {loading ? "⏳ กำลังส่งคำขอ..." : selectedPack.price > balance ? "❌ ยอดเงินไม่พอ" : "📤 ส่งคำขอเติมเกม"}
      </button>
      {selectedPack.price > balance && <div style={{ color: "var(--err)", fontSize: 12, textAlign: "center", marginTop: 8 }}>ขาดอีก ฿{(selectedPack.price - balance).toLocaleString()}</div>}
    </div>
  </div>;

  // ── Step 3: กรอก ID ─────────────────────────────────────────
  if (step === 3) return <div className="topup-game-page">
    <button className="back-btn" onClick={() => setStep(2)}>← ย้อนกลับ</button>
    <div className="tg-step-header">
      {selectedGame.image && <img src={selectedGame.image} alt={selectedGame.name} className="tg-step-game-img" onError={e => e.target.style.display = "none"} />}
      <div><div className="tg-step-game-name">{selectedGame.icon} {selectedGame.name}</div><div className="tg-step-pack-label">{selectedPack.label} · ฿{selectedPack.price.toLocaleString()}</div></div>
    </div>
    <div className="tg-form-box">
      <div className="form-group"><label>{selectedGame.idLabel} *</label><input value={gameId} onChange={e => setGameId(e.target.value)} placeholder={`กรอก ${selectedGame.idLabel}`} /></div>
      {selectedGame.needServer && <div className="form-group"><label>Server / Zone *</label><input value={server} onChange={e => setServer(e.target.value)} placeholder="เช่น TH, SEA, Asia" /></div>}
      <div className="form-group"><label>หมายเหตุ (ถ้ามี)</label><input value={note} onChange={e => setNote(e.target.value)} placeholder="เช่น ต้องการเพิ่มเติม" /></div>
      <div className="balance-chip-topup" style={{ marginBottom: 12 }}>💰 ยอดของคุณ: <strong>฿{balance.toLocaleString()}</strong></div>
      <button className="btn-primary btn-full" onClick={() => { if (!gameId.trim()) { showToast("กรุณากรอก " + selectedGame.idLabel, "error"); return; } if (selectedGame.needServer && !server.trim()) { showToast("กรุณากรอก Server", "error"); return; } setStep(4); }}>ถัดไป → ตรวจสอบข้อมูล</button>
    </div>
  </div>;

  // ── Step 2: เลือกแพ็คเกจ ─────────────────────────────────────
  if (step === 2) return <div className="topup-game-page">
    <button className="back-btn" onClick={() => setStep(1)}>← เปลี่ยนเกม</button>
    <div className="tg-game-header">
      {selectedGame.image ? <img src={selectedGame.image} alt={selectedGame.name} className="tg-game-hero-img" onError={e => e.target.style.display = "none"} /> : <div className="tg-game-hero-icon">{selectedGame.icon}</div>}
      <div><div className="tg-game-hero-name">{selectedGame.name}</div><div className="tg-game-hero-sub">{selectedGame.autoTopup ? "🤖 เติมอัตโนมัติ · รวดเร็ว" : "👨‍💻 แอดมินเติมให้ · ภายใน 30 นาที"}</div></div>
    </div>
    <div className="tg-packages-title">เลือกแพ็คเกจ</div>
    <div className="tg-packages-grid">
      {selectedGame.packages?.map(pkg => <div key={pkg.id} className={`tg-pkg-card ${selectedPack?.id === pkg.id ? "selected" : ""} ${pkg.popular ? "popular" : ""}`} onClick={() => setSelectedPack(pkg)}>
        {pkg.popular && <div className="tg-pkg-badge popular">🔥 ยอดนิยม</div>}
        {pkg.bonus && <div className="tg-pkg-badge bonus">{pkg.bonus}</div>}
        {pkg.image ? <img src={pkg.image} alt={pkg.label} className="tg-pkg-img" onError={e => e.target.style.display = "none"} /> : <div className="tg-pkg-icon">{selectedGame.icon}</div>}
        <div className="tg-pkg-label">{pkg.label}</div>
        <div className="tg-pkg-price">฿{pkg.price.toLocaleString()}</div>
      </div>)}
    </div>
    {selectedPack && <div className="tg-pack-selected-bar">
      <span>เลือก: <strong>{selectedPack.label}</strong> · ฿{selectedPack.price.toLocaleString()}</span>
      <button className="btn-primary" onClick={() => setStep(3)}>กรอก ID →</button>
    </div>}
  </div>;

  // ── Step 6: ประวัติเติมเกม ─────────────────────────────────────
  if (step === 6) return <div className="topup-game-page">
    <button className="back-btn" onClick={() => setStep(1)}>← กลับ</button>
    <div className="topup-game-title" style={{ fontSize: 20, marginBottom: 4 }}>📋 ประวัติเติมเกม</div>
    <div style={{ fontSize: 13, color: "var(--tx3)", marginBottom: 16 }}>คลิก ⭐ รีวิวได้เมื่อ order เสร็จสิ้น</div>
    {myOrders.length === 0 ? <div className="empty-state">ยังไม่มีประวัติ</div> :
      <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
        {myOrders.map(o => {
          const si = getStatusInfo(o.status);
          return <div key={o.id} style={{ background: "var(--sf2)", borderRadius: 14, padding: "14px 16px", border: "1px solid var(--bdr2)" }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", marginBottom: 8 }}>
              <div style={{ fontWeight: 700, fontSize: 14 }}>{o.gameName} — {o.packageLabel}</div>
              <span style={{ fontSize: 11, padding: "3px 10px", borderRadius: 20, background: si.bg, color: si.color, fontWeight: 700, whiteSpace: "nowrap" }}>{si.label}</span>
            </div>
            <div style={{ fontSize: 12, color: "var(--tx2)", display: "flex", flexDirection: "column", gap: 3 }}>
              <div>🆔 ID: <code style={{ color: "var(--p)" }}>{o.gameId}{o.server ? " | " + o.server : ""}</code></div>
              <div>💰 ฿{o.price?.toLocaleString()} · 📋 {o.ref}</div>
              <div style={{ color: "var(--tx3)" }}>🗓 {fmtDate(o.createdAt) || "—"}</div>
            </div>
            {/* ── REVIEW BUTTON (ปิดไว้ชั่วคราว — เปิดโดยลบ comment) ──
            {o.status === "approved" && !o.reviewed && (
              <button onClick={() => { setReviewModal(o); setReviewRating(5); setReviewText(""); }}
                style={{ marginTop: 10, padding: "6px 14px", borderRadius: 20, background: "rgba(245,158,11,0.15)", border: "1px solid #f59e0b", color: "#f59e0b", fontSize: 12, fontFamily: "Kanit,sans-serif", cursor: "pointer", fontWeight: 700 }}>
                ⭐ รีวิวคำสั่งนี้
              </button>
            )}
            {o.reviewed && <div style={{ marginTop: 8, fontSize: 11, color: "#10b981" }}>✅ รีวิวแล้ว ขอบคุณ!</div>}
            ── */}
          </div>;
        })}
      </div>}
    {/* ── REVIEW MODAL (ปิดไว้ชั่วคราว — เปิดโดยลบ comment) ──────
    {reviewModal && <div className="overlay" onClick={e => e.target.classList.contains("overlay") && setReviewModal(null)}>
      <div className="modal">
        <div className="modal-title">⭐ รีวิวการเติมเกม</div>
        <div style={{ fontSize: 13, color: "var(--tx2)", marginBottom: 12 }}>{reviewModal.gameName} — {reviewModal.packageLabel}</div>
        <div style={{ marginBottom: 14 }}>
          <label style={{ fontSize: 12, color: "var(--tx2)", display: "block", marginBottom: 8 }}>คะแนน</label>
          <div style={{ display: "flex", gap: 8 }}>
            {[1, 2, 3, 4, 5].map(n => <button key={n} onClick={() => setReviewRating(n)}
              style={{ fontSize: 28, background: "none", border: "none", cursor: "pointer", opacity: n <= reviewRating ? 1 : 0.3, transition: "all 0.1s" }}>⭐</button>)}
          </div>
        </div>
        <div className="form-group"><label>ความคิดเห็น (ถ้ามี)</label>
          <textarea value={reviewText} onChange={e => setReviewText(e.target.value)} rows={3} placeholder="บริการดีไหม? ได้รับเร็วแค่ไหน?" style={{ resize: "vertical" }} />
        </div>
        <div className="modal-actions">
          <button className="btn-primary" onClick={submitReview} disabled={reviewLoading}>{reviewLoading ? "⏳ กำลังส่ง..." : "✅ ส่งรีวิว"}</button>
          <button className="btn-ghost" onClick={() => setReviewModal(null)}>ยกเลิก</button>
        </div>
      </div>
    </div>}
    ────────────────────────────────────────────────────────── */}
  </div>;

  // ── Step 1: เลือกเกม ─────────────────────────────────────────
  return <div className="topup-game-page">
    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 4 }}>
      <button className="back-btn" style={{ marginBottom: 0 }} onClick={onBack}>← กลับหน้าหลัก</button>
      <button onClick={() => setStep(6)} style={{ fontSize: 12, padding: "6px 14px", borderRadius: 20, background: "var(--sf2)", border: "1px solid var(--bdr2)", color: "var(--tx2)", fontFamily: "Kanit,sans-serif", cursor: "pointer", display: "flex", alignItems: "center", gap: 5 }}>
        📋 ประวัติ{myOrders.length > 0 && <span style={{ background: "var(--p)", color: "#fff", borderRadius: 99, fontSize: 10, padding: "0 6px", fontWeight: 700 }}>{myOrders.length}</span>}
      </button>
    </div>
    <div className="topup-game-title">🎮 เติมเกม</div>
    <div className="topup-game-sub">ใช้ยอดเงินในระบบเติมได้เลย · ปลอดภัย 100%</div>
    <div className="balance-chip-topup">💰 ยอดของคุณ: <strong>฿{balance.toLocaleString()}</strong></div>
    <div className="tg-games-grid">
      {gamesLoading ? (
        <div className="empty-state" style={{ gridColumn: "1/-1" }}>⏳ กำลังโหลด...</div>
      ) : games.length === 0 ? (
        <div className="empty-state" style={{ gridColumn: "1/-1" }}>
          <div style={{ fontSize: 48, marginBottom: 12 }}>🎮</div>
          <div style={{ fontWeight: 700, color: "var(--tx)", marginBottom: 6 }}>ยังไม่มีเกม</div>
          <div style={{ fontSize: 12, color: "var(--tx3)" }}>แอดมินกำลังเพิ่มเกมเร็ว ๆ นี้</div>
        </div>
      ) : games.map(g => <div key={g.id} className="tg-game-card" onClick={() => { setSelectedGame(g); setSelectedPack(null); setStep(2); }}>
        {g.image ? <img src={g.image} alt={g.name} className="tg-game-card-img" onError={e => e.target.style.display = "none"} /> : null}
        <div className="tg-game-card-icon-fallback" style={{ display: g.image ? "none" : "flex" }}>{g.icon}</div>
        <div className="tg-game-card-body">
          <div className="tg-game-card-name">{g.name}</div>
          <div className="tg-game-card-count">{g.packages?.length || 0} แพ็คเกจ</div>
          {g.autoTopup && <div className="tg-game-card-auto">⚡ Auto</div>}
        </div>
      </div>)}
    </div>
  </div>;
}

// ─── ADMIN CHAT PANEL — archive + delete ─────────────────────
// ─── ADMIN CHAT PANEL ─────────────────────────────────────────
function AdminChatPanel({ user, userDoc, chatCollection = "chats", title = "💬 แชทลูกค้า" }) {
  const [chats, setChats] = useState([]);
  const [active, setActive] = useState(null);
  const [filter, setFilter] = useState("active");
  const [toast, showToast] = useToast();
  const [confirm, confirmModal] = useConfirm();

  useEffect(() => {
    const unsub = onSnapshot(
      query(collection(db, chatCollection), orderBy("updatedAt", "desc")),
      snap => setChats(snap.docs.map(d => ({ id: d.id, ...d.data() })).filter(c => !c.deleted))
    );
    return unsub;
  }, [chatCollection]);

  const archive = async c => { await updateDoc(doc(db, chatCollection, c.id), { archived: true }); if (active?.id === c.id) setActive(null); showToast("📦 จัดเก็บแล้ว"); };
  const unarchive = async c => { await updateDoc(doc(db, chatCollection, c.id), { archived: false }); showToast("📂 เปิดอีกครั้ง"); };
  const deleteChat = async c => {
    const ok = await confirm({
      title: "🗑️ ลบแชทนี้?",
      message: `ลบแชทของ "${c.userName}" ออกจากระบบ — แอดมินจะไม่เห็นอีก`,
      confirmText: "ลบเลย", cancelText: "ยกเลิก", type: "danger"
    });
    if (!ok) return;
    await updateDoc(doc(db, chatCollection, c.id), { deleted: true });
    if (active?.id === c.id) setActive(null);
    showToast("🗑️ ลบแล้ว");
  };

  const visible = chats.filter(c => filter === "active" ? !c.archived : c.archived);
  const unreadCount = chats.filter(c => c.unreadAdmin && !c.archived).length;

  const typeIcon = c => c.type === "topup" ? "💳" : c.type === "order" ? "🛒" : c.type === "topupgame" ? "🎮" : "💬";
  const typeLabel = c => c.type === "topup" ? `เติมเงิน ฿${c.amount?.toLocaleString()}` : c.type === "order" ? c.productName : c.type === "topupgame" ? c.gameName : "Support";

  return (
    <div className="admin-chat-wrap">
      <Toast t={toast} />
      {confirmModal}
      <div className="chat-list">
        <div className="chat-list-header">
          <div style={{ fontWeight: 700, fontSize: 13, color: "var(--tx)" }}>
            {title.replace(/^[^\s]+\s/, "")}
            {unreadCount > 0 && <span style={{ marginLeft: 8, background: "#ef4444", color: "#fff", borderRadius: 99, fontSize: 10, fontWeight: 800, padding: "2px 7px" }}>{unreadCount} ใหม่</span>}
          </div>
          <div style={{ display: "flex", gap: 4 }}>
            <button className={`cf-btn ${filter === "active" ? "active" : ""}`} onClick={() => setFilter("active")}>เปิด</button>
            <button className={`cf-btn ${filter === "archived" ? "active" : ""}`} onClick={() => setFilter("archived")}>เก็บ</button>
          </div>
        </div>

        {visible.length === 0 && (
          <div style={{ padding: 24, color: "var(--tx3)", fontSize: 13, textAlign: "center" }}>
            {filter === "active" ? "ไม่มีแชทใหม่ 🎉" : "ไม่มีแชทที่เก็บไว้"}
          </div>
        )}

        {visible.map(c => (
          <div key={c.id}
            className={`chat-list-item ${active?.id === c.id ? "active" : ""}`}
            onClick={async () => {
              setActive(c);
              const adminDisplayName = userDoc?.displayName || user.email?.split("@")[0] || "Admin";
              try {
                await setDoc(doc(db, chatCollection, c.id), {
                  unreadAdmin: false,
                  lastAdminName: c.lastAdminName || adminDisplayName
                }, { merge: true });
              } catch (_) { }
            }}
            style={{ borderLeft: c.unreadAdmin ? "3px solid #ef4444" : "3px solid transparent", background: c.unreadAdmin ? "rgba(239,68,68,0.05)" : "" }}>
            <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
              <div style={{ position: "relative", flexShrink: 0 }}>
                <div style={{ width: 42, height: 42, borderRadius: "50%", background: c.type === "topup" ? "rgba(245,158,11,0.2)" : c.type === "order" ? "rgba(168,85,247,0.2)" : "rgba(16,185,129,0.15)", display: "flex", alignItems: "center", justifyContent: "center", fontSize: 20, overflow: "hidden" }}>
                  {c.userAvatarUrl ? <img src={c.userAvatarUrl} alt="" style={{ width: "100%", height: "100%", objectFit: "cover" }} /> : typeIcon(c)}
                </div>
                {c.unreadAdmin && <span style={{ position: "absolute", top: -1, right: -1, width: 11, height: 11, borderRadius: "50%", background: "#ef4444", border: "2px solid var(--bg)" }} />}
              </div>
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ display: "flex", justifyContent: "space-between" }}>
                  <span style={{ fontWeight: c.unreadAdmin ? 800 : 600, fontSize: 13, color: c.unreadAdmin ? "var(--tx)" : "var(--tx2)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", maxWidth: 110 }}>{c.userName}</span>
                  <span style={{ fontSize: 10, color: "var(--tx3)", flexShrink: 0 }}>{fmtTime(c.updatedAt) || ""}</span>
                </div>
                <div style={{ fontSize: 11, color: "var(--tx3)", marginTop: 1 }}>{typeIcon(c)} {typeLabel(c)}</div>
                <div style={{ fontSize: 12, color: c.unreadAdmin ? "var(--tx2)" : "var(--tx3)", fontWeight: c.unreadAdmin ? 700 : 400, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", marginTop: 2 }}>
                  {c.lastMsg?.slice(0, 32) || "..."}
                  {c.unreadAdmin && <span style={{ marginLeft: 6, color: "#ef4444", fontWeight: 800 }}>● ใหม่</span>}
                </div>
              </div>
            </div>
          </div>
        ))}
      </div>

      <div className="chat-window">
        {!active ? (
          <div style={{ display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", height: "100%", gap: 10, color: "var(--tx3)" }}>
            <div style={{ fontSize: 48 }}>💬</div>
            <div style={{ fontSize: 14 }}>เลือกแชทเพื่อตอบกลับ</div>
            {unreadCount > 0 && <div style={{ fontSize: 12, color: "#ef4444", fontWeight: 700 }}>มี {unreadCount} แชทที่ยังไม่ได้อ่าน!</div>}
          </div>
        ) : (
          <>
            <div className="chat-action-bar">
              <div>
                <div style={{ fontSize: 13, fontWeight: 700, color: "var(--tx2)" }}>{active.userName}</div>
                <div style={{ fontSize: 11, color: "var(--tx3)" }}>{typeIcon(active)} {typeLabel(active)}</div>
                {active.lastAdminName && (
                  <div style={{ fontSize: 10, color: "#a855f7", marginTop: 2, fontWeight: 700 }}>
                    👤 รับผิดชอบ: {active.lastAdminName}
                  </div>
                )}
              </div>
              <div style={{ display: "flex", gap: 6 }}>
                {!active.archived
                  ? <button className="chat-action-btn archive" onClick={() => archive(active)}>📦 เก็บ</button>
                  : <button className="chat-action-btn unarchive" onClick={() => unarchive(active)}>📂 เปิด</button>}
                <button className="chat-action-btn delete" onClick={() => deleteChat(active)}>🗑️</button>
              </div>
            </div>
            <ChatRoom chatId={active.id} chatCol={chatCollection} user={user} userDoc={userDoc} isAdmin={true}
              title={active.userName}
              subtitle={typeLabel(active)} />
          </>
        )}
      </div>
    </div>
  );
}


// ─── ADMIN USERS PANEL ────────────────────────────────────────
function AdminUsersPanel({ isSuperAdmin }) {
  const [users, setUsers] = useState([]); const [toast, showToast] = useToast();
  useEffect(() => {
    const unsub = onSnapshot(collection(db, "users"), snap => setUsers(snap.docs.map(d => ({ id: d.id, ...d.data() }))));
    return unsub;
  }, []);
  const online = users.filter(u => u.online);
  const setRole = async (u, role) => {
    await updateDoc(doc(db, "users", u.id), { role });
    const label = role === "gameadmin" ? "Game Admin" : role === "admin" ? "Admin" : "User";
    showToast(`✅ ตั้ง ${u.displayName || u.email} เป็น ${label} แล้ว`);
  };
  return <div>
    <Toast t={toast} />
    <div style={{ display: "flex", gap: 12, marginBottom: 16, flexWrap: "wrap" }}>
      <div className="stat-card" style={{ flex: 1, minWidth: 120 }}><div className="stat-icon">👥</div><div className="stat-val">{users.length}</div><div className="stat-label">ผู้ใช้ทั้งหมด</div></div>
      <div className="stat-card" style={{ flex: 1, minWidth: 120 }}><div className="stat-icon">🟢</div><div className="stat-val">{online.length}</div><div className="stat-label">ออนไลน์อยู่</div></div>
    </div>
    <div className="users-grid">{users.sort((a, b) => (b.online ? 1 : 0) - (a.online ? 1 : 0)).map(u => <div key={u.id} className="user-card">
      <div className="user-card-avatar">{u.avatarUrl ? <img src={u.avatarUrl} alt="av" style={{ width: 56, height: 56, borderRadius: "50%", objectFit: "cover" }} /> : <span>😊</span>}</div>
      <div className="user-card-name"><span className={u.online ? "online-dot" : "offline-dot"} />{u.displayName || u.email?.split("@")[0]}</div>
      <div className="user-card-email">{u.email}</div>
      <div className="user-card-balance">฿{Number(u.balance || 0).toLocaleString()}</div>
      <div style={{ fontSize: 10, color: u.online ? "var(--ok)" : "var(--tx3)", marginBottom: 8 }}>{u.online ? "🟢 ออนไลน์" : u.lastSeen?.toDate?.() ? "เห็นล่าสุด " + fmtDate(u.lastSeen) : "ไม่ทราบ"}</div>
      {u.bio && <div style={{ fontSize: 11, color: "var(--tx3)", marginBottom: 8, fontStyle: "italic" }}>{u.bio.slice(0, 60)}</div>}
      <div style={{ marginBottom: 8 }}>
        {SUPER_ADMIN_EMAILS.includes(u.email)
          ? <span className="role-badge super">👑 Super Admin</span>
          : u.role === "gameadmin" ? <span className="role-badge game">🎮 Game Admin</span>
            : u.role === "admin" ? <span className="role-badge" style={{ background: "rgba(245,158,11,0.15)", color: "#f59e0b", border: "1px solid rgba(245,158,11,0.3)", borderRadius: 20, padding: "2px 10px", fontSize: 11, fontWeight: 700 }}>⚙️ Admin</span>
              : <span className="role-badge user">👤 User</span>}
      </div>
      {isSuperAdmin && !SUPER_ADMIN_EMAILS.includes(u.email) && (
        <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
          {(u.role === "admin" || u.role === "gameadmin")
            ? <button className="btn-del" style={{ fontSize: 11, padding: "4px 10px" }} onClick={() => setRole(u, "user")}>❌ ถอด</button>
            : <button className="btn-edit" style={{ fontSize: 11, padding: "4px 10px" }} onClick={() => setRole(u, "admin")}>⚙️ แต่งตั้ง Admin</button>}
          {u.role === "admin" && <button className="btn-edit" style={{ fontSize: 11, padding: "4px 10px", background: "rgba(139,92,246,0.15)", borderColor: "#8b5cf6" }} onClick={() => setRole(u, "gameadmin")}>🔼 Game Admin</button>}
          {u.role !== "gameadmin" && u.role !== "admin" && <button className="btn-edit" style={{ fontSize: 11, padding: "4px 10px", background: "rgba(139,92,246,0.15)", borderColor: "#8b5cf6" }} onClick={() => setRole(u, "gameadmin")}>🎮 Game Admin</button>}
        </div>
      )}
    </div>)}</div>
  </div>;
}

// ─── SEARCH PANEL (shared) ────────────────────────────────────
function SearchPanel({ searchGameOnly = false }) {
  const [searchRef, setSearchRef] = useState(""); const [searchResult, setSearchResult] = useState(null); const [searching, setSearching] = useState(false);
  const doSearch = async () => {
    if (!searchRef.trim()) return;
    setSearching(true); setSearchResult(null);
    if (!searchGameOnly) {
      const q1 = await getDocs(query(collection(db, "orders"), where("ref", "==", searchRef.trim())));
      if (!q1.empty) { setSearchResult({ type: "order", data: q1.docs[0].data() }); setSearching(false); return; }
      const q2 = await getDocs(query(collection(db, "orders"), where("key", "==", searchRef.trim())));
      if (!q2.empty) { setSearchResult({ type: "order", data: q2.docs[0].data() }); setSearching(false); return; }
    }
    const q3 = await getDocs(query(collection(db, "topupgame_requests"), where("ref", "==", searchRef.trim())));
    if (!q3.empty) { setSearchResult({ type: "topupgame", data: q3.docs[0].data() }); setSearching(false); return; }
    setSearchResult({ type: "notfound" }); setSearching(false);
  };
  return <div style={{ maxWidth: 600, margin: "0 auto", padding: "20px 0" }}>
    <div className="section-title">🔍 ค้นหาด้วยเลขอ้างอิง / รหัสเกม</div>
    <div style={{ display: "flex", gap: 10, marginBottom: 20 }}>
      <input value={searchRef} onChange={e => setSearchRef(e.target.value)} placeholder="กรอก REF... หรือรหัสเกม" onKeyDown={e => e.key === "Enter" && doSearch()} style={{ flex: 1 }} />
      <button className="btn-primary" onClick={doSearch} disabled={searching}>{searching ? "⏳" : "🔍 ค้นหา"}</button>
    </div>
    {searchResult && (searchResult.type === "notfound"
      ? <div className="empty-state">❌ ไม่พบข้อมูล กรุณาตรวจสอบเลขอ้างอิง</div>
      : <div className="search-result-box">
        <div className="search-result-title">{searchResult.type === "order" ? "🛒 พบออร์เดอร์" : "🎮 พบคำขอเติมเกม"}</div>
        {searchResult.type === "order" && <>
          <div className="sr-row"><span>สินค้า:</span><strong>{searchResult.data.productName}</strong></div>
          <div className="sr-row"><span>ผู้ซื้อ:</span><span>{searchResult.data.buyerName} ({searchResult.data.buyerEmail})</span></div>
          <div className="sr-row"><span>ราคา:</span><span className="price-cell">฿{searchResult.data.price?.toLocaleString()}</span></div>
          <div className="sr-row"><span>เลขอ้างอิง:</span><code>{searchResult.data.ref}</code></div>
          <div className="sr-row"><span>รหัสเกม:</span><code className="key-cell">{searchResult.data.key}</code></div>
          <div className="sr-row"><span>สถานะ:</span><span className="status-badge approved">✅ {searchResult.data.status}</span></div>
          <div className="sr-row"><span>เวลา:</span><span className="muted">{fmtDate(searchResult.data.createdAt) || "—"}</span></div>
        </>}
        {searchResult.type === "topupgame" && <>
          <div className="sr-row"><span>เกม:</span><strong>{searchResult.data.gameName}</strong></div>
          <div className="sr-row"><span>Game ID:</span><code>{searchResult.data.gameId}</code></div>
          <div className="sr-row"><span>จำนวน:</span><span className="price-cell">฿{searchResult.data.amount?.toLocaleString()}</span></div>
          <div className="sr-row"><span>เลขอ้างอิง:</span><code>{searchResult.data.ref}</code></div>
          <div className="sr-row"><span>สถานะ:</span><span className={`status-badge ${searchResult.data.status}`}>{searchResult.data.status === "pending" ? "⏳ รอดำเนินการ" : searchResult.data.status === "approved" ? "✅ เสร็จแล้ว" : "❌ ปฏิเสธ"}</span></div>
        </>}
      </div>
    )}
  </div>;
}

// ─── ADMIN GAME PACKAGE MANAGER ──────────────────────────────
// จัดการหมวดหมู่เกม + แพ็คเกจ: เพิ่ม/แก้ไข/ลบได้ทั้งหมด
function AdminGamePackageManager({ showToast }) {
  const [games, setGames] = useState([]);
  const [loading, setLoading] = useState(true);
  const [editGame, setEditGame] = useState(null);   // null=list, obj=edit game, "new"=new game
  const [editPkg, setEditPkg] = useState(null);     // { gameId, pkg|null }
  const [confirm, confirmModal] = useConfirm();

  // ─ form state สำหรับเกม ─
  const emptyGame = { name: "", icon: "🎮", image: "", idLabel: "Player ID", needServer: false, autoTopup: false };
  const [gForm, setGForm] = useState(emptyGame);

  // ─ form state สำหรับแพ็คเกจ ─
  const emptyPkg = { label: "", amount: "", price: "", popular: false, bonus: "" };
  const [pForm, setPForm] = useState(emptyPkg);

  useEffect(() => {
    const unsub = onSnapshot(collection(db, "topupgame_packages"), snap => {
      if (!snap.empty) setGames(snap.docs.map(d => ({ id: d.id, ...d.data() })).sort((a, b) => (a.order || 0) - (b.order || 0)));
      else {
        // โหลด DEFAULT ครั้งแรก
        import("./App").catch(() => { });
      }
      setLoading(false);
    });
    return unsub;
  }, []);

  // ── บันทึกเกม ─────────────────────────────────────────────
  const saveGame = async () => {
    if (!gForm.name.trim()) { showToast("กรุณากรอกชื่อเกม", "error"); return; }
    if (!gForm.idLabel.trim()) { showToast("กรุณากรอก ID Label", "error"); return; }
    const data = {
      name: gForm.name.trim(), icon: gForm.icon.trim() || "🎮",
      image: gForm.image.trim(), idLabel: gForm.idLabel.trim(),
      needServer: !!gForm.needServer, autoTopup: !!gForm.autoTopup,
      order: editGame === "new" ? (games.length + 1) : (editGame.order || 0),
      packages: editGame === "new" ? [] : (editGame.packages || [])
    };
    try {
      if (editGame === "new") {
        const newId = gForm.name.trim().toLowerCase().replace(/\s+/g, "_").replace(/[^a-z0-9_]/g, "");
        await setDoc(doc(db, "topupgame_packages", newId || `game_${Date.now()}`), data);
        showToast(`✅ เพิ่มเกม "${data.name}" แล้ว`);
      } else {
        await updateDoc(doc(db, "topupgame_packages", editGame.id), data);
        showToast(`✅ อัปเดต "${data.name}" แล้ว`);
      }
      setEditGame(null); setGForm(emptyGame);
    } catch (e) { showToast("Error: " + e.message, "error"); }
  };

  // ── ลบเกม ─────────────────────────────────────────────────
  const deleteGame = async (g) => {
    const ok = await confirm({
      title: "🗑️ ลบหมวดหมู่เกม?",
      message: `ลบ "${g.name}" และแพ็คเกจทั้งหมด ${g.packages?.length || 0} รายการ\n\nไม่สามารถกู้คืนได้`,
      confirmText: "ลบเลย", cancelText: "ยกเลิก", type: "danger"
    });
    if (!ok) return;
    try {
      await deleteDoc(doc(db, "topupgame_packages", g.id));
      showToast(`🗑️ ลบ "${g.name}" แล้ว`);
    } catch (e) { showToast("Error: " + e.message, "error"); }
  };

  // ── บันทึกแพ็คเกจ ──────────────────────────────────────────
  const savePkg = async () => {
    if (!pForm.label.trim()) { showToast("กรุณากรอกชื่อแพ็คเกจ", "error"); return; }
    if (!pForm.price || isNaN(+pForm.price) || +pForm.price <= 0) { showToast("ราคาไม่ถูกต้อง", "error"); return; }
    const game = games.find(g => g.id === editPkg.gameId);
    if (!game) return;
    const pkgs = [...(game.packages || [])];
    const newPkg = {
      id: editPkg.pkg ? editPkg.pkg.id : `pkg_${Date.now()}`,
      label: pForm.label.trim(), amount: Number(pForm.amount) || 0,
      price: Number(pForm.price), popular: !!pForm.popular,
      bonus: pForm.bonus.trim(), image: ""
    };
    if (editPkg.pkg) {
      const idx = pkgs.findIndex(p => p.id === editPkg.pkg.id);
      if (idx >= 0) pkgs[idx] = newPkg; else pkgs.push(newPkg);
    } else {
      pkgs.push(newPkg);
    }
    try {
      await updateDoc(doc(db, "topupgame_packages", editPkg.gameId), { packages: pkgs });
      showToast(editPkg.pkg ? "✅ อัปเดตแพ็คเกจแล้ว" : "✅ เพิ่มแพ็คเกจแล้ว");
      setEditPkg(null); setPForm(emptyPkg);
    } catch (e) { showToast("Error: " + e.message, "error"); }
  };

  // ── ลบแพ็คเกจ ─────────────────────────────────────────────
  const deletePkg = async (gameId, pkg) => {
    const ok = await confirm({
      title: "🗑️ ลบแพ็คเกจ?",
      message: `ลบ "${pkg.label}" ราคา ฿${pkg.price?.toLocaleString()}`,
      confirmText: "ลบเลย", cancelText: "ยกเลิก", type: "danger"
    });
    if (!ok) return;
    const game = games.find(g => g.id === gameId);
    const pkgs = (game.packages || []).filter(p => p.id !== pkg.id);
    try {
      await updateDoc(doc(db, "topupgame_packages", gameId), { packages: pkgs });
      showToast("🗑️ ลบแพ็คเกจแล้ว");
    } catch (e) { showToast("Error: " + e.message, "error"); }
  };

  if (loading) return <div className="empty-state">⏳ กำลังโหลด...</div>;

  // ── UI: ฟอร์มแก้ไขเกม ─────────────────────────────────────
  if (editGame) return (
    <div className="pkg-manager">
      {confirmModal}
      <div className="pkg-manager-header">
        <button className="back-btn" onClick={() => { setEditGame(null); setGForm(emptyGame); }}>← กลับ</button>
        <div className="pkg-manager-title">{editGame === "new" ? "➕ เพิ่มหมวดหมู่เกมใหม่" : `✏️ แก้ไข: ${editGame.name}`}</div>
      </div>
      <div className="pkg-form-box">
        <div className="form-grid">
          <div className="form-group">
            <label>ชื่อเกม *</label>
            <input value={gForm.name} onChange={e => setGForm({ ...gForm, name: e.target.value })} placeholder="เช่น Free Fire, Roblox" />
          </div>
          <div className="form-group">
            <label>Icon (Emoji)</label>
            <input value={gForm.icon} onChange={e => setGForm({ ...gForm, icon: e.target.value })} placeholder="🎮" style={{ fontSize: 22 }} />
          </div>
          <div className="form-group">
            <label>ชื่อ ID ที่ต้องกรอก *</label>
            <input value={gForm.idLabel} onChange={e => setGForm({ ...gForm, idLabel: e.target.value })} placeholder="เช่น Player ID, Username, UID" />
          </div>
          <div className="form-group">
            <label>URL รูปเกม</label>
            <input value={gForm.image} onChange={e => setGForm({ ...gForm, image: e.target.value })} placeholder="https://..." />
          </div>
        </div>
        <div style={{ display: "flex", gap: 16, marginBottom: 20 }}>
          <label className="pkg-toggle">
            <input type="checkbox" checked={gForm.needServer} onChange={e => setGForm({ ...gForm, needServer: e.target.checked })} />
            <span>ต้องระบุ Server / Zone</span>
          </label>
          <label className="pkg-toggle">
            <input type="checkbox" checked={gForm.autoTopup} onChange={e => setGForm({ ...gForm, autoTopup: e.target.checked })} />
            <span>⚡ เติมอัตโนมัติ</span>
          </label>
        </div>
        <div className="form-actions">
          <button className="btn-primary" onClick={saveGame}>{editGame === "new" ? "➕ สร้างหมวดหมู่" : "💾 บันทึก"}</button>
          <button className="btn-ghost" onClick={() => { setEditGame(null); setGForm(emptyGame); }}>ยกเลิก</button>
        </div>
      </div>
    </div>
  );

  // ── UI: ฟอร์มแก้ไขแพ็คเกจ ─────────────────────────────────
  if (editPkg) {
    const game = games.find(g => g.id === editPkg.gameId);
    return (
      <div className="pkg-manager">
        {confirmModal}
        <div className="pkg-manager-header">
          <button className="back-btn" onClick={() => { setEditPkg(null); setPForm(emptyPkg); }}>← กลับ</button>
          <div className="pkg-manager-title">{editPkg.pkg ? `✏️ แก้ไขแพ็คเกจ` : `➕ เพิ่มแพ็คเกจ`} — {game?.name}</div>
        </div>
        <div className="pkg-form-box">
          <div className="form-grid">
            <div className="form-group">
              <label>ชื่อแพ็คเกจ *</label>
              <input value={pForm.label} onChange={e => setPForm({ ...pForm, label: e.target.value })} placeholder="เช่น 310 💎 เพชร, 800 Robux" />
            </div>
            <div className="form-group">
              <label>จำนวน (Currency)</label>
              <input type="number" value={pForm.amount} onChange={e => setPForm({ ...pForm, amount: e.target.value })} placeholder="310" />
            </div>
            <div className="form-group">
              <label>ราคา (฿) *</label>
              <input type="number" value={pForm.price} onChange={e => setPForm({ ...pForm, price: e.target.value })} placeholder="100" />
            </div>
            <div className="form-group">
              <label>ป้าย Bonus (ถ้ามี)</label>
              <input value={pForm.bonus} onChange={e => setPForm({ ...pForm, bonus: e.target.value })} placeholder="เช่น Best Value, พิเศษ" />
            </div>
          </div>
          <label className="pkg-toggle" style={{ marginBottom: 20 }}>
            <input type="checkbox" checked={pForm.popular} onChange={e => setPForm({ ...pForm, popular: e.target.checked })} />
            <span>🔥 ยอดนิยม (แสดงป้าย)</span>
          </label>
          <div className="form-actions">
            <button className="btn-primary" onClick={savePkg}>{editPkg.pkg ? "💾 บันทึก" : "➕ เพิ่มแพ็คเกจ"}</button>
            <button className="btn-ghost" onClick={() => { setEditPkg(null); setPForm(emptyPkg); }}>ยกเลิก</button>
          </div>
        </div>
      </div>
    );
  }

  // ── UI: รายการหมวดหมู่ทั้งหมด ──────────────────────────────
  return (
    <div className="pkg-manager">
      {confirmModal}
      <div className="pkg-manager-header">
        <div className="pkg-manager-title">🎮 จัดการหมวดหมู่เกม</div>
        <button className="btn-primary" style={{ fontSize: 13, padding: "8px 18px" }}
          onClick={() => { setEditGame("new"); setGForm(emptyGame); }}>
          ➕ เพิ่มเกมใหม่
        </button>
      </div>

      {games.length === 0 && (
        <div className="empty-state">ยังไม่มีหมวดหมู่ กด "เพิ่มเกมใหม่" เพื่อเริ่มต้น</div>
      )}

      <div className="pkg-game-list">
        {games.map(g => (
          <div key={g.id} className="pkg-game-card">
            {/* ─ header ─ */}
            <div className="pkg-game-card-header">
              <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                {g.image
                  ? <img src={g.image} alt={g.name} style={{ width: 36, height: 36, borderRadius: 8, objectFit: "cover" }} onError={e => e.target.style.display = "none"} />
                  : <span style={{ fontSize: 28 }}>{g.icon}</span>}
                <div>
                  <div style={{ fontWeight: 800, fontSize: 15, color: "var(--tx)" }}>{g.name}</div>
                  <div style={{ fontSize: 11, color: "var(--tx3)" }}>
                    ID: {g.idLabel}{g.needServer ? " · Server" : ""}{g.autoTopup ? " · ⚡ Auto" : ""}
                  </div>
                </div>
              </div>
              <div style={{ display: "flex", gap: 6 }}>
                <button className="btn-edit" style={{ fontSize: 11, padding: "4px 12px" }}
                  onClick={() => { setEditGame(g); setGForm({ name: g.name, icon: g.icon || "🎮", image: g.image || "", idLabel: g.idLabel || "", needServer: !!g.needServer, autoTopup: !!g.autoTopup }); }}>
                  ✏️ แก้ไข
                </button>
                <button className="btn-del" style={{ fontSize: 11, padding: "4px 10px" }} onClick={() => deleteGame(g)}>🗑</button>
              </div>
            </div>

            {/* ─ แพ็คเกจ ─ */}
            <div className="pkg-pkg-list">
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 8 }}>
                <div style={{ fontSize: 12, color: "var(--tx2)", fontWeight: 700 }}>แพ็คเกจ ({g.packages?.length || 0})</div>
                <button style={{ fontSize: 11, padding: "3px 10px", borderRadius: 8, background: "rgba(139,92,246,0.15)", border: "1px solid rgba(139,92,246,0.4)", color: "#a855f7", cursor: "pointer", fontFamily: "Kanit,sans-serif" }}
                  onClick={() => { setEditPkg({ gameId: g.id, pkg: null }); setPForm(emptyPkg); }}>
                  ➕ เพิ่มแพ็คเกจ
                </button>
              </div>
              {(!g.packages || g.packages.length === 0) && (
                <div style={{ fontSize: 12, color: "var(--tx3)", textAlign: "center", padding: "10px 0" }}>ยังไม่มีแพ็คเกจ</div>
              )}
              <div className="pkg-pkg-grid">
                {g.packages?.map(pkg => (
                  <div key={pkg.id} className={`pkg-pkg-item ${pkg.popular ? "popular" : ""}`}>
                    <div className="pkg-pkg-label">{pkg.label}</div>
                    <div className="pkg-pkg-price">฿{pkg.price?.toLocaleString()}</div>
                    {pkg.popular && <div className="pkg-tag popular">🔥 ยอดนิยม</div>}
                    {pkg.bonus && <div className="pkg-tag bonus">{pkg.bonus}</div>}
                    <div className="pkg-pkg-actions">
                      <button onClick={() => { setEditPkg({ gameId: g.id, pkg }); setPForm({ label: pkg.label, amount: String(pkg.amount || ""), price: String(pkg.price), popular: !!pkg.popular, bonus: pkg.bonus || "" }); }}>✏️</button>
                      <button onClick={() => deletePkg(g.id, pkg)}>🗑</button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

// ─── ADMIN TOPUP GAME MODAL — admin เติมเกมให้ลูกค้าโดยตรง ──
function AdminTopupGameModal({ user, userDoc, onClose, showToast }) {
  const [games, setGames] = useState([]);
  const [users, setUsers] = useState([]);
  const [step, setStep] = useState(1); // 1=เลือก user 2=เลือกเกม+แพ็ค 3=กรอก ID 4=confirm
  const [selUser, setSelUser] = useState(null);
  const [userSearch, setUserSearch] = useState("");
  const [selGame, setSelGame] = useState(null);
  const [selPkg, setSelPkg] = useState(null);
  const [gameId, setGameId] = useState("");
  const [server, setServer] = useState("");
  const [note, setNote] = useState("");
  const [loading, setLoading] = useState(false);
  const [confirm, confirmModal] = useConfirm();

  useEffect(() => {
    const u1 = onSnapshot(collection(db, "topupgame_packages"), snap => {
      if (!snap.empty) setGames(snap.docs.map(d => ({ id: d.id, ...d.data() })));
    });
    const u2 = onSnapshot(collection(db, "users"), snap => {
      setUsers(snap.docs.map(d => ({ id: d.id, ...d.data() })));
    });
    return () => { u1(); u2(); };
  }, []);

  const filteredUsers = users.filter(u =>
    (u.displayName || "").toLowerCase().includes(userSearch.toLowerCase()) ||
    (u.email || "").toLowerCase().includes(userSearch.toLowerCase())
  );

  const submit = async () => {
    const ok = await confirm({
      title: "✅ ยืนยันเติมเกมให้ลูกค้า",
      message: `👤 ${selUser.displayName || selUser.email}\n🎮 ${selGame.name} · ${selPkg.label}\n🆔 ID: ${gameId}${server ? " | " + server : ""}\n💰 ฿${selPkg.price.toLocaleString()} (admin เติมให้ฟรี ไม่หักเงิน user)`,
      confirmText: "✅ เติมเลย", cancelText: "ยกเลิก", type: "success"
    });
    if (!ok) return;
    setLoading(true);
    try {
      const ref = mkRef();
      const adminName = userDoc?.displayName || user.email?.split("@")[0] || "Admin";
      const chatId = `topupgame_admin_${user.uid}_${Date.now()}`;

      // บันทึก request — status approved ทันที ไม่หักเงิน
      await addDoc(collection(db, "topupgame_requests"), {
        uid: selUser.id, email: selUser.email,
        userName: selUser.displayName || selUser.email,
        game: selGame.id, gameName: selGame.name,
        packageId: selPkg.id, packageLabel: selPkg.label,
        packageAmount: selPkg.amount, price: selPkg.price,
        gameId: gameId.trim(), server: server.trim(),
        note: `[Admin เติมให้] ${note.trim()}`,
        ref, autoTopup: selGame.autoTopup || false,
        status: "approved",
        approvedBy: user.uid, approvedByName: adminName,
        approvedAt: serverTimestamp(),
        adminTopup: true,    // flag ว่า admin เติมให้
        createdAt: serverTimestamp(), chatId
      });

      // สร้างแชทแจ้งลูกค้า
      await setDoc(doc(db, "topupgame_chats", chatId), {
        chatId, uid: selUser.id,
        userName: selUser.displayName || selUser.email,
        email: selUser.email, type: "topupgame",
        gameName: selGame.name, gameId: gameId.trim(),
        packageLabel: selPkg.label, amount: selPkg.price,
        ref, lastMsg: `Admin เติม ${selGame.name} ให้แล้ว`,
        updatedAt: serverTimestamp(), unreadAdmin: false, unreadUser: true,
        archived: false, deleted: false
      });
      await addDoc(collection(db, "topupgame_chats", chatId, "messages"), {
        text: `🎁 Admin เติมเกม "${selGame.name}" ให้คุณแล้ว!\n📦 แพ็คเกจ: ${selPkg.label}\n🆔 ID: ${gameId}${server ? " | " + server : ""}\n📋 REF: ${ref}\n👤 เติมโดย: ${adminName}\n\nขอบคุณที่ใช้บริการ KEYSHOP 😊`,
        sender: "admin", senderName: adminName,
        uid: user.uid, pinned: true, image: null, createdAt: serverTimestamp()
      });

      showToast(`✅ เติม ${selGame.name} ให้ ${selUser.displayName || selUser.email} แล้ว`);
      onClose();
    } catch (e) { showToast("Error: " + e.message, "error"); }
    setLoading(false);
  };

  return (
    <Overlay onClose={onClose} wide>
      {confirmModal}
      <div className="modal-title">🎁 Admin เติมเกมให้ลูกค้า</div>

      {/* ─ Step indicator ─ */}
      <div className="atg-steps">
        {["เลือกลูกค้า", "เลือกเกม", "กรอก ID", "ยืนยัน"].map((s, i) => (
          <div key={i} className={`atg-step ${step === i + 1 ? "active" : step > i + 1 ? "done" : ""}`}>
            <div className="atg-step-dot">{step > i + 1 ? "✓" : i + 1}</div>
            <div className="atg-step-label">{s}</div>
          </div>
        ))}
      </div>

      {/* ─ Step 1: เลือก User ─ */}
      {step === 1 && (
        <div>
          <div className="form-group">
            <label>ค้นหาลูกค้า</label>
            <input value={userSearch} onChange={e => setUserSearch(e.target.value)}
              placeholder="ค้นหาด้วยชื่อหรืออีเมล..." autoFocus />
          </div>
          <div className="atg-user-list">
            {filteredUsers.slice(0, 20).map(u => (
              <div key={u.id} className={`atg-user-item ${selUser?.id === u.id ? "selected" : ""}`}
                onClick={() => setSelUser(u)}>
                <div className="atg-user-avatar">
                  {u.avatarUrl ? <img src={u.avatarUrl} alt="" /> : "😊"}
                </div>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ fontWeight: 700, fontSize: 13, color: "var(--tx)" }}>{u.displayName || "—"}</div>
                  <div style={{ fontSize: 11, color: "var(--tx3)" }}>{u.email}</div>
                </div>
                <div style={{ fontSize: 12, color: "#f59e0b", fontWeight: 700, fontFamily: "Rajdhani,sans-serif" }}>
                  ฿{Number(u.balance || 0).toLocaleString()}
                </div>
              </div>
            ))}
            {filteredUsers.length === 0 && <div style={{ textAlign: "center", color: "var(--tx3)", padding: 24 }}>ไม่พบลูกค้า</div>}
          </div>
          <div className="modal-actions" style={{ marginTop: 16 }}>
            <button className="btn-ghost" onClick={onClose}>ยกเลิก</button>
            <button className="btn-primary" onClick={() => setStep(2)} disabled={!selUser}>
              ถัดไป → เลือกเกม
            </button>
          </div>
        </div>
      )}

      {/* ─ Step 2: เลือกเกม + แพ็คเกจ ─ */}
      {step === 2 && (
        <div>
          <div style={{ fontSize: 12, color: "var(--tx3)", marginBottom: 12, padding: "8px 12px", background: "var(--sf2)", borderRadius: 10 }}>
            👤 ลูกค้า: <strong style={{ color: "var(--tx)" }}>{selUser?.displayName || selUser?.email}</strong>
          </div>
          {!selGame ? (
            <div className="atg-game-grid">
              {games.map(g => (
                <div key={g.id} className="atg-game-card" onClick={() => { setSelGame(g); setSelPkg(null); }}>
                  {g.image
                    ? <img src={g.image} alt={g.name} onError={e => e.target.style.display = "none"} style={{ width: 44, height: 44, borderRadius: 8, objectFit: "cover" }} />
                    : <span style={{ fontSize: 36 }}>{g.icon}</span>}
                  <div style={{ fontSize: 13, fontWeight: 700, color: "var(--tx)", marginTop: 6, textAlign: "center" }}>{g.name}</div>
                  <div style={{ fontSize: 10, color: "var(--tx3)" }}>{g.packages?.length || 0} แพ็คเกจ</div>
                </div>
              ))}
            </div>
          ) : (
            <>
              <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 12 }}>
                <button onClick={() => { setSelGame(null); setSelPkg(null); }} style={{ background: "none", border: "none", color: "var(--p)", cursor: "pointer", fontSize: 13, fontFamily: "Kanit,sans-serif" }}>← เปลี่ยนเกม</button>
                <span style={{ fontSize: 13, fontWeight: 700 }}>{selGame.icon} {selGame.name}</span>
              </div>
              <div className="tg-packages-grid">
                {selGame.packages?.map(pkg => (
                  <div key={pkg.id} className={`tg-pkg-card ${selPkg?.id === pkg.id ? "selected" : ""} ${pkg.popular ? "popular" : ""}`}
                    onClick={() => setSelPkg(pkg)}>
                    {pkg.popular && <div className="tg-pkg-badge popular">🔥</div>}
                    {pkg.bonus && <div className="tg-pkg-badge bonus">{pkg.bonus}</div>}
                    <div className="tg-pkg-icon">{selGame.icon}</div>
                    <div className="tg-pkg-label">{pkg.label}</div>
                    <div className="tg-pkg-price">฿{pkg.price?.toLocaleString()}</div>
                  </div>
                ))}
              </div>
            </>
          )}
          <div className="modal-actions" style={{ marginTop: 16 }}>
            <button className="btn-ghost" onClick={() => { setStep(1); setSelGame(null); setSelPkg(null); }}>← กลับ</button>
            <button className="btn-primary" onClick={() => setStep(3)} disabled={!selGame || !selPkg}>
              ถัดไป → กรอก ID
            </button>
          </div>
        </div>
      )}

      {/* ─ Step 3: กรอก Game ID ─ */}
      {step === 3 && (
        <div>
          <div style={{ background: "var(--sf2)", borderRadius: 10, padding: "10px 14px", marginBottom: 16, fontSize: 12 }}>
            👤 <strong>{selUser?.displayName}</strong> · 🎮 {selGame?.name} · {selPkg?.label} · <span style={{ color: "#a855f7", fontWeight: 700 }}>฿{selPkg?.price?.toLocaleString()}</span>
          </div>
          <div className="form-group">
            <label>{selGame?.idLabel} *</label>
            <input value={gameId} onChange={e => setGameId(e.target.value)} placeholder={`กรอก ${selGame?.idLabel}`} autoFocus />
          </div>
          {selGame?.needServer && (
            <div className="form-group">
              <label>Server / Zone *</label>
              <input value={server} onChange={e => setServer(e.target.value)} placeholder="เช่น TH, SEA, Asia" />
            </div>
          )}
          <div className="form-group">
            <label>หมายเหตุ (ถ้ามี)</label>
            <input value={note} onChange={e => setNote(e.target.value)} placeholder="หมายเหตุเพิ่มเติม..." />
          </div>
          <div style={{ padding: "10px 14px", background: "rgba(139,92,246,0.08)", borderRadius: 10, border: "1px solid rgba(139,92,246,0.25)", fontSize: 12, color: "#a855f7", marginBottom: 16 }}>
            ℹ️ Admin เติมให้ — <strong>ไม่หักเงินจาก wallet ลูกค้า</strong> ระบบจะบันทึกว่า admin เติมให้โดยตรง
          </div>
          <div className="modal-actions">
            <button className="btn-ghost" onClick={() => setStep(2)}>← กลับ</button>
            <button className="btn-primary" onClick={() => {
              if (!gameId.trim()) { showToast("กรุณากรอก " + selGame?.idLabel, "error"); return; }
              if (selGame?.needServer && !server.trim()) { showToast("กรุณากรอก Server", "error"); return; }
              setStep(4);
            }}>ถัดไป → ยืนยัน</button>
          </div>
        </div>
      )}

      {/* ─ Step 4: Confirm ─ */}
      {step === 4 && (
        <div>
          <div style={{ background: "linear-gradient(135deg,rgba(139,92,246,0.1),rgba(139,92,246,0.05))", border: "1.5px solid rgba(139,92,246,0.3)", borderRadius: 14, padding: "16px", marginBottom: 16 }}>
            <div style={{ fontWeight: 800, fontSize: 15, marginBottom: 12, color: "var(--tx)" }}>🔍 ตรวจสอบข้อมูล</div>
            {[
              ["👤 ลูกค้า", selUser?.displayName || selUser?.email],
              ["🎮 เกม", `${selGame?.icon} ${selGame?.name}`],
              ["📦 แพ็คเกจ", selPkg?.label],
              ["🆔 Game ID", `${gameId}${server ? " | " + server : ""}`],
              ["💰 ราคา", `฿${selPkg?.price?.toLocaleString()} (admin เติมให้ฟรี)`],
              ...(note ? [["📝 หมายเหตุ", note]] : [])
            ].map(([k, v]) => (
              <div key={k} style={{ display: "flex", gap: 10, marginBottom: 8, fontSize: 13 }}>
                <span style={{ color: "var(--tx3)", minWidth: 110 }}>{k}</span>
                <strong style={{ color: "var(--tx)" }}>{v}</strong>
              </div>
            ))}
          </div>
          <div className="modal-actions">
            <button className="btn-ghost" onClick={() => setStep(3)}>← กลับ</button>
            <button className="btn-primary" onClick={submit} disabled={loading}
              style={{ background: "linear-gradient(135deg,#065f46,#10b981)" }}>
              {loading ? "⏳ กำลังดำเนินการ..." : "🎁 ยืนยันเติมเกมให้ลูกค้า"}
            </button>
          </div>
        </div>
      )}
    </Overlay>
  );
}

// ─── ADMIN QUEUE PANEL ────────────────────────────────────────
// แสดงรายการรอดำเนินการทั้งหมดในที่เดียว — ใช้ได้ทั้ง Super Admin และ Game Admin
function AdminQueuePanel({ user, userDoc, showToast, orders = [], topups = [], gameReqs = [], onApproveTopup, onRejectTopup, onApproveGame, onRejectGame, onMarkTradeDone }) {
  const [expandedSection, setExpandedSection] = useState("all");

  const pendingTrade = orders.filter(o => !o.tradeStatus || o.tradeStatus === "pending");
  const pendingTopups = topups.filter(t => t.status === "pending");
  const pendingGame = gameReqs.filter(r => r.status === "pending");
  const total = pendingTrade.length + pendingTopups.length + pendingGame.length;

  if (total === 0) return (
    <div className="queue-empty">
      <div style={{ fontSize: 64, marginBottom: 12 }}>🎉</div>
      <div style={{ fontSize: 16, fontWeight: 700, color: "var(--tx)", marginBottom: 6 }}>ไม่มีรายการรอดำเนินการ</div>
      <div style={{ fontSize: 13, color: "var(--tx3)" }}>ทุกอย่างเรียบร้อยดี!</div>
    </div>
  );

  const SectionHeader = ({ icon, label, count, color, sectionKey }) => (
    <div
      className="queue-section-header"
      onClick={() => setExpandedSection(expandedSection === sectionKey ? null : sectionKey)}
      style={{ borderColor: color + "44" }}
    >
      <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
        <span style={{ fontSize: 22 }}>{icon}</span>
        <span style={{ fontWeight: 800, fontSize: 14, color: "var(--tx)" }}>{label}</span>
        <span className="queue-count-badge" style={{ background: color + "22", color }}>{count} รายการ</span>
      </div>
      <span style={{ color: "var(--tx3)", fontSize: 18 }}>{expandedSection === sectionKey ? "▲" : "▼"}</span>
    </div>
  );

  return (
    <div className="admin-queue-panel">
      <div className="queue-summary-bar">
        <div className="queue-summary-item">
          <span style={{ fontSize: 22 }}>⚡</span>
          <div>
            <div style={{ fontSize: 20, fontWeight: 800, color: "#f59e0b", fontFamily: "Rajdhani,sans-serif" }}>{pendingTrade.length}</div>
            <div style={{ fontSize: 11, color: "var(--tx3)" }}>รอเทรด</div>
          </div>
        </div>
        <div className="queue-summary-divider" />
        <div className="queue-summary-item">
          <span style={{ fontSize: 22 }}>💳</span>
          <div>
            <div style={{ fontSize: 20, fontWeight: 800, color: "#f59e0b", fontFamily: "Rajdhani,sans-serif" }}>{pendingTopups.length}</div>
            <div style={{ fontSize: 11, color: "var(--tx3)" }}>รอตรวจสลิป</div>
          </div>
        </div>
        <div className="queue-summary-divider" />
        <div className="queue-summary-item">
          <span style={{ fontSize: 22 }}>🎮</span>
          <div>
            <div style={{ fontSize: 20, fontWeight: 800, color: "#f59e0b", fontFamily: "Rajdhani,sans-serif" }}>{pendingGame.length}</div>
            <div style={{ fontSize: 11, color: "var(--tx3)" }}>รอเติมเกม</div>
          </div>
        </div>
        <div className="queue-summary-divider" />
        <div className="queue-summary-item">
          <span style={{ fontSize: 22 }}>📋</span>
          <div>
            <div style={{ fontSize: 20, fontWeight: 800, color: "#ef4444", fontFamily: "Rajdhani,sans-serif" }}>{total}</div>
            <div style={{ fontSize: 11, color: "var(--tx3)" }}>ทั้งหมด</div>
          </div>
        </div>
      </div>

      {/* ── รอเทรด ── */}
      {pendingTrade.length > 0 && (
        <div className="queue-section">
          <SectionHeader icon="⚡" label="รอเทรดในเกม" count={pendingTrade.length} color="#f59e0b" sectionKey="trade" />
          {(expandedSection === "trade" || expandedSection === "all") && (
            <div className="queue-items">
              {pendingTrade.map(o => (
                <div key={o.id} className="queue-item queue-item-trade">
                  <div className="qi-header">
                    <div>
                      <div className="qi-title">🛒 {o.productName}</div>
                      <div className="qi-sub">👤 {o.buyerName} · {o.buyerEmail}</div>
                    </div>
                    <div className="qi-price">฿{o.price?.toLocaleString()}</div>
                  </div>
                  <div className="qi-details">
                    <div className="qi-detail-row">
                      <span>🔑 รหัส</span>
                      <code className="qi-code">{o.key}</code>
                    </div>
                    <div className="qi-detail-row">
                      <span>📋 REF</span>
                      <span style={{ fontSize: 11, color: "var(--tx2)" }}>{o.ref}</span>
                    </div>
                    <div className="qi-detail-row">
                      <span>🗓 เวลา</span>
                      <span style={{ fontSize: 11, color: "var(--tx3)" }}>{fmtDate(o.createdAt)}</span>
                    </div>
                  </div>
                  <button className="qi-action-btn qi-btn-approve" onClick={() => onMarkTradeDone(o)}>
                    ✅ เทรดเสร็จแล้ว — แจ้งลูกค้า
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* ── รอตรวจสลิป ── */}
      {pendingTopups.length > 0 && (
        <div className="queue-section">
          <SectionHeader icon="💳" label="รอตรวจสลิปเติมเงิน" count={pendingTopups.length} color="#f59e0b" sectionKey="topup" />
          {(expandedSection === "topup" || expandedSection === "all") && (
            <div className="queue-items">
              {pendingTopups.map(t => (
                <div key={t.id} className="queue-item queue-item-topup">
                  <div className="qi-header">
                    <div>
                      <div className="qi-title">💳 {t.userName}</div>
                      <div className="qi-sub">{t.email}</div>
                    </div>
                    <div className="qi-price" style={{ color: "#f59e0b" }}>฿{t.amount?.toLocaleString()}</div>
                  </div>
                  {t.slipImage && (
                    <div style={{ marginBottom: 10 }}>
                      <img src={t.slipImage} alt="slip"
                        onClick={() => window.open(t.slipImage)}
                        style={{ width: 90, height: 90, objectFit: "cover", borderRadius: 10, border: "1.5px solid var(--bdr2)", cursor: "zoom-in" }} />
                      <div style={{ fontSize: 10, color: "var(--tx3)", marginTop: 4 }}>คลิกเพื่อขยาย</div>
                    </div>
                  )}
                  <div className="qi-detail-row" style={{ marginBottom: 12 }}>
                    <span>🗓 เวลา</span>
                    <span style={{ fontSize: 11, color: "var(--tx3)" }}>{fmtDate(t.createdAt)}</span>
                  </div>
                  {t.payChannel && (
                    <div className="qi-detail-row" style={{ marginBottom: 12 }}>
                      <span>💳 ช่องทาง</span>
                      <span style={{ fontSize: 11, fontWeight: 700, color: t.payChannel === "truemoney" ? "#f97316" : "#a855f7" }}>
                        {t.payChannel === "truemoney" ? "🔴 TrueMoney Wallet" : "🏦 โอนธนาคาร"}
                      </span>
                    </div>
                  )}
                  <div className="qi-actions">
                    <button className="qi-action-btn qi-btn-approve" onClick={() => onApproveTopup(t)}>
                      ✅ อนุมัติ
                    </button>
                    <button className="qi-action-btn qi-btn-reject" onClick={() => onRejectTopup(t)}>
                      ❌ ปฏิเสธ
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* ── รอเติมเกม ── */}
      {pendingGame.length > 0 && (
        <div className="queue-section">
          <SectionHeader icon="🎮" label="รอเติมเกม" count={pendingGame.length} color="#a855f7" sectionKey="game" />
          {(expandedSection === "game" || expandedSection === "all") && (
            <div className="queue-items">
              {pendingGame.map(t => (
                <div key={t.id} className="queue-item queue-item-game">
                  <div className="qi-header">
                    <div>
                      <div className="qi-title">🎮 {t.gameName}</div>
                      <div className="qi-sub">👤 {t.userName} · {t.email}</div>
                    </div>
                    <div className="qi-price" style={{ color: "#a855f7" }}>฿{(t.price || t.amount)?.toLocaleString()}</div>
                  </div>
                  <div className="qi-details">
                    <div className="qi-detail-row">
                      <span>🆔 Game ID</span>
                      <code className="qi-code">{t.gameId}{t.server ? " | " + t.server : ""}</code>
                    </div>
                    <div className="qi-detail-row">
                      <span>📦 แพ็คเกจ</span>
                      <span style={{ fontSize: 12, color: "var(--tx2)" }}>{t.packageLabel}</span>
                    </div>
                    <div className="qi-detail-row">
                      <span>📋 REF</span>
                      <span style={{ fontSize: 11, color: "var(--tx2)" }}>{t.ref}</span>
                    </div>
                    <div className="qi-detail-row">
                      <span>🗓 เวลา</span>
                      <span style={{ fontSize: 11, color: "var(--tx3)" }}>{fmtDate(t.createdAt)}</span>
                    </div>
                    {t.note && (
                      <div className="qi-detail-row">
                        <span>📝 หมายเหตุ</span>
                        <span style={{ fontSize: 11, color: "#f59e0b" }}>{t.note}</span>
                      </div>
                    )}
                  </div>
                  <div className="qi-actions">
                    <button className="qi-action-btn qi-btn-approve" onClick={() => onApproveGame(t)}>
                      ✅ อนุมัติ — หักเงิน
                    </button>
                    <button className="qi-action-btn qi-btn-reject" onClick={() => onRejectGame(t)}>
                      ❌ ปฏิเสธ
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

// ─── SUPER ADMIN PAGE ─────────────────────────────────────────
// ─── SUPER ADMIN PAGE ─────────────────────────────────────────
function AdminPage({ products, user, userDoc, onBack }) {
  const [tab, setTab] = useState("dashboard");
  const [orders, setOrders] = useState([]);
  const [topups, setTopups] = useState([]);
  const [topupGameReqs, setTopupGameReqs] = useState([]);
  const [unreadShop, setUnreadShop] = useState(0);
  const [unreadGame, setUnreadGame] = useState(0);
  const [editP, setEditP] = useState(null);
  const [toast, showToast] = useToast();
  const [confirm, confirmModal] = useConfirm();
  const [form, setForm] = useState({ name: "", category: "", price: "", stock: "", image: "", description: "" });
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  useEffect(() => {
    const u1 = onSnapshot(query(collection(db, "orders"), orderBy("createdAt", "desc")), snap => setOrders(snap.docs.map(d => ({ id: d.id, ...d.data() }))));
    const u2 = onSnapshot(query(collection(db, "topups"), orderBy("createdAt", "desc")), snap => setTopups(snap.docs.map(d => ({ id: d.id, ...d.data() }))));
    const u3 = onSnapshot(query(collection(db, "topupgame_requests"), orderBy("createdAt", "desc")), snap => setTopupGameReqs(snap.docs.map(d => ({ id: d.id, ...d.data() }))));
    const u4 = onSnapshot(collection(db, "chats"), snap => setUnreadShop(snap.docs.filter(d => d.data().unreadAdmin && !d.data().archived && !d.data().deleted).length));
    const u5 = onSnapshot(collection(db, "topupgame_chats"), snap => setUnreadGame(snap.docs.filter(d => d.data().unreadAdmin && !d.data().archived && !d.data().deleted).length));
    return () => { u1(); u2(); u3(); u4(); u5(); };
  }, []);

  const revenue = orders.reduce((s, o) => s + (o.price || 0), 0);
  const pendingTopup = topups.filter(t => t.status === "pending").length;
  const pendingGame = topupGameReqs.filter(t => t.status === "pending").length;
  const pendingTrade = orders.filter(o => !o.tradeStatus || o.tradeStatus === "pending").length;

  // helper: แจ้ง user ผ่านแชท — ค้นแชทเดิมก่อนเสมอ ไม่สร้างแชทใหม่
  const notifyUser = async (uid, msg, email, userName, chatId, chatCol = "chats") => {
    try {
      let tid = chatId;
      // ถ้าไม่มี chatId → ค้นหาแชทที่มีอยู่แล้วของ uid นี้ใน collection นั้น
      if (!tid) {
        const existingSnap = await getDocs(query(collection(db, chatCol), where("uid", "==", uid)));
        if (!existingSnap.empty) {
          // เลือกแชทล่าสุด
          const sorted = existingSnap.docs.sort((a, b) => (b.data().updatedAt?.seconds || 0) - (a.data().updatedAt?.seconds || 0));
          tid = sorted[0].id;
        }
      }
      // ถ้ายังไม่มีแชทเลย ค่อยสร้างใหม่
      if (!tid) tid = `support_${uid}`;
      const ref = doc(db, chatCol, tid);
      const snap = await getDoc(ref);
      if (!snap.exists()) {
        await setDoc(ref, { chatId: tid, uid, userName: userName || email || uid, email: email || "", type: "support", productName: "แจ้งเตือน", orderRef: "", lastMsg: msg.slice(0, 50), updatedAt: serverTimestamp(), unreadAdmin: false, unreadUser: true, archived: false, deleted: false });
      } else {
        await setDoc(ref, { lastMsg: msg.slice(0, 50), updatedAt: serverTimestamp(), unreadUser: true }, { merge: true });
      }
      await addDoc(collection(db, chatCol, tid, "messages"), { text: msg, sender: "admin", senderName: userDoc?.displayName || "KEYSHOP Support", uid: user.uid, pinned: false, image: null, createdAt: serverTimestamp() });
    } catch (e) { console.error("notifyUser:", e); }
  };

  // อนุมัติสลิป
  const approve = async t => {
    const ok1 = await confirm({ title: "✅ อนุมัติการเติมเงิน", message: `เติมเงิน ฿${t.amount?.toLocaleString()} ให้ ${t.userName}\n\nยืนยันว่าสลิปถูกต้องแล้ว?`, confirmText: "✅ อนุมัติ", cancelText: "ยกเลิก", type: "success" });
    if (!ok1) return;
    try {
      const uRef = doc(db, "users", t.uid);
      const uSnap = await getDoc(uRef);
      if (uSnap.exists()) {
        await updateDoc(uRef, { balance: Number(uSnap.data().balance || 0) + Number(t.amount) });
      } else {
        const qs = await getDocs(query(collection(db, "users"), where("email", "==", t.email)));
        if (!qs.empty) await updateDoc(doc(db, "users", qs.docs[0].id), { balance: Number(qs.docs[0].data().balance || 0) + Number(t.amount) });
        else { showToast("❌ ไม่พบ user", "error"); return; }
      }
      const adminName = userDoc?.displayName || user.email?.split("@")[0] || "Admin";
      await updateDoc(doc(db, "topups", t.id), { status: "approved", approvedAt: serverTimestamp(), approvedBy: user.uid, approvedByName: adminName });
      await notifyUser(t.uid, `✅ เติมเงิน ฿${t.amount?.toLocaleString()} สำเร็จแล้ว!\n💰 ยอดเงินอัปเดตแล้ว ตรวจสอบได้เลยครับ 😊\n👤 อนุมัติโดย: ${adminName}`, t.email, t.userName, t.chatId, "chats");
      showToast(`✅ อนุมัติ ฿${t.amount?.toLocaleString()} ให้ ${t.userName}`);
    } catch (e) { showToast("Error: " + e.message, "error"); console.error("approve error:", e); }
  };

  const reject = async t => {
    const ok2 = await confirm({ title: "❌ ปฏิเสธสลิปนี้?", message: `ปฏิเสธสลิปเติมเงิน ฿${t.amount?.toLocaleString()} ของ ${t.userName}\n\nระบบจะแจ้งลูกค้าทันที`, confirmText: "❌ ปฏิเสธ", cancelText: "ยกเลิก", type: "danger" });
    if (!ok2) return;
    try {
      const adminName = userDoc?.displayName || user.email?.split("@")[0] || "Admin";
      await updateDoc(doc(db, "topups", t.id), { status: "rejected", rejectedAt: serverTimestamp(), rejectedBy: user.uid, rejectedByName: adminName });
      await notifyUser(t.uid, `❌ สลิปเติมเงิน ฿${t.amount?.toLocaleString()} ไม่ผ่านการตรวจสอบ\nกรุณาติดต่อทีมงานหากมีข้อสงสัย 🙏\n👤 ตรวจสอบโดย: ${adminName}`, t.email, t.userName, t.chatId, "chats");
      showToast("ปฏิเสธแล้ว");
    } catch (e) { showToast("Error: " + e.message, "error"); console.error("reject error:", e); }
  };

  const approveGame = async t => {
    const ok3 = await confirm({ title: "✅ อนุมัติเติมเกม", message: `${t.gameName} · ${t.packageLabel}\n👤 ${t.userName}\n💰 หักเงิน ฿${(t.price || t.amount)?.toLocaleString()}`, confirmText: "✅ อนุมัติ & หักเงิน", cancelText: "ยกเลิก", type: "success" });
    if (!ok3) return;
    try {
      const uRef = doc(db, "users", t.uid);
      const uSnap = await getDoc(uRef);
      if (uSnap.exists()) {
        const cur = uSnap.data().balance || 0;
        if (cur < (t.price || t.amount || 0)) { showToast(`❌ ยอดเงิน user ไม่พอ`, "error"); return; }
        await updateDoc(uRef, { balance: Number(cur) - Number(t.price || t.amount || 0) });
      } else {
        const qs = await getDocs(query(collection(db, "users"), where("email", "==", t.email)));
        if (!qs.empty) {
          const cur = qs.docs[0].data().balance || 0;
          if (cur < (t.price || t.amount || 0)) { showToast(`❌ ยอดเงิน user ไม่พอ`, "error"); return; }
          await updateDoc(doc(db, "users", qs.docs[0].id), { balance: Number(cur) - Number(t.price || t.amount || 0) });
        } else { showToast("❌ ไม่พบ user", "error"); return; }
      }
      const adminName = userDoc?.displayName || user.email?.split("@")[0] || "Admin";
      await updateDoc(doc(db, "topupgame_requests", t.id), { status: "approved", approvedBy: user.uid, approvedByName: adminName, approvedAt: serverTimestamp() });
      await notifyUser(t.uid, `✅ อนุมัติคำขอเติมเกม "${t.gameName}" แล้ว!\n📦 แพ็คเกจ: ${t.packageLabel}\n🆔 ID: ${t.gameId}\n💰 หักเงิน ฿${(t.price || t.amount)?.toLocaleString()}\n📋 REF: ${t.ref}\n👤 อนุมัติโดย: ${adminName}\n\nทีมงานกำลังดำเนินการเติมให้นะครับ 😊`, t.email, t.userName, t.chatId, "topupgame_chats");
      showToast(`✅ อนุมัติ ${t.gameName} — หักเงิน ฿${(t.price || t.amount)?.toLocaleString()} แล้ว`);
    } catch (e) { showToast(e.message, "error"); }
  };
  const rejectGame = async t => {
    const ok4 = await confirm({ title: "❌ ปฏิเสธคำขอเติมเกม", message: `${t.gameName} · ${t.packageLabel}\n👤 ${t.userName}\n\nระบบจะแจ้งลูกค้าทันที`, confirmText: "❌ ปฏิเสธ", cancelText: "ยกเลิก", type: "danger" });
    if (!ok4) return;
    const adminName = userDoc?.displayName || user.email?.split("@")[0] || "Admin";
    await updateDoc(doc(db, "topupgame_requests", typeof t === "string" ? t : t.id), { status: "rejected", rejectedBy: user.uid, rejectedByName: adminName, rejectedAt: serverTimestamp() });
    if (typeof t !== "string") await notifyUser(t.uid, `❌ คำขอเติมเกม "${t.gameName}" ไม่ผ่านการอนุมัติ\nกรุณาติดต่อทีมงานหากมีข้อสงสัย 🙏\n👤 ตรวจสอบโดย: ${adminName}`, t.email, t.userName, t.chatId, "topupgame_chats");
    showToast("ปฏิเสธแล้ว");
  };

  // เทรดเสร็จ
  const markTradeDone = async o => {
    try {
      await updateDoc(doc(db, "orders", o.id), { tradeStatus: "done", tradedAt: serverTimestamp(), tradedBy: userDoc?.displayName || user.email });
      await notifyUser(o.uid, `✅ เทรดสินค้าเสร็จแล้ว!\n🎮 ${o.productName}\n🔑 รหัส: ${o.key}\nหากไม่ได้รับ แจ้งทีมงานได้เลยครับ 😊`, o.buyerEmail, o.buyerName, `order_${o.ref}`);
      showToast(`✅ เทรดเสร็จ · แจ้ง ${o.buyerName} แล้ว`);
    } catch (e) { showToast("Error: " + e.message, "error"); }
  };

  const delProd = async id => {
    const ok = await confirm({ title: "🗑️ ลบสินค้า?", message: "ลบสินค้านี้ออกจากร้านค้า — ไม่สามารถกู้คืนได้", confirmText: "ลบเลย", cancelText: "ยกเลิก", type: "danger" });
    if (!ok) return;
    await deleteDoc(doc(db, "products", id)); showToast("ลบแล้ว");
  };
  const startEdit = p => { setEditP(p); setForm({ name: p.name, category: p.category, price: String(p.price), stock: String(p.stock), image: p.image || "", description: p.description || "" }); setTab("add"); };
  const resetForm = () => { setEditP(null); setForm({ name: "", category: "", price: "", stock: "", image: "", description: "" }); };
  const saveProd = async () => {
    if (!form.name.trim()) { showToast("กรุณากรอกชื่อสินค้า", "error"); return; }
    if (!form.price || isNaN(+form.price) || +form.price <= 0) { showToast("ราคาไม่ถูกต้อง", "error"); return; }
    const data = { name: form.name.trim(), category: form.category, price: +form.price, stock: +form.stock, image: form.image.trim(), description: form.description.trim() };
    try {
      if (editP) { await updateDoc(doc(db, "products", editP.id), data); showToast("✅ อัปเดตแล้ว"); }
      else { await addDoc(collection(db, "products"), { ...data, createdAt: serverTimestamp() }); showToast("✅ เพิ่มสินค้าแล้ว"); }
      resetForm(); setTab("products");
    } catch (e) { showToast("Error: " + e.message, "error"); }
  };

  const chartData = (() => {
    const days = [];
    for (let i = 6; i >= 0; i--) {
      const d = new Date(); d.setDate(d.getDate() - i);
      const total = orders.filter(o => { const od = o.createdAt?.toDate?.(); return od && od.toDateString() === d.toDateString(); }).reduce((s, o) => s + (o.price || 0), 0);
      days.push({ label: `${d.getDate()}/${d.getMonth() + 1}`, total });
    }
    return days;
  })();
  const maxBar = Math.max(...chartData.map(d => d.total), 1);

  const totalPending = pendingTrade + pendingTopup + pendingGame;
  const [showAdminTopup, setShowAdminTopup] = useState(false);

  const TABS = [
    { key: "dashboard", icon: "📊", label: "ภาพรวม" },
    { key: "queue", icon: "⏳", label: "คิวรอ", badge: totalPending },
    { key: "products", icon: "📦", label: "สินค้า" },
    { key: "orders", icon: "⚡", label: "ออร์เดอร์", badge: pendingTrade },
    { key: "sales_history", icon: "📋", label: "ประวัติขาย" },
    { key: "topups", icon: "💳", label: "เติมเงิน", badge: pendingTopup },
    { key: "topupgame_req", icon: "🎮", label: "คำขอเกม", badge: pendingGame },
    { key: "game_packages", icon: "🗂️", label: "จัดการเกม" },
    { key: "chat", icon: "💬", label: "แชทหลัก", badge: unreadShop },
    { key: "chat_game", icon: "🎮", label: "แชทเกม", badge: unreadGame },
    { key: "users", icon: "👥", label: "สมาชิก" },
    { key: "search", icon: "🔍", label: "ค้นหา" },
    { key: "add", icon: editP ? "✏️" : "➕", label: editP ? "แก้ไข" : "เพิ่มสินค้า" },
  ];

  return (
    <div className="admin-page">
      <div className="admin-header">
        <div style={{ display: "flex", alignItems: "center", gap: 12, flexWrap: "wrap" }}>
          <button className="back-btn" onClick={onBack}>← กลับ</button>
          <div><div className="admin-title">⚙️ Admin Dashboard</div><div className="admin-sub">Super Admin · KEYSHOP</div></div>
        </div>
        <div className="tab-bar desktop-tabs">
          {TABS.map(({ key, icon, label, badge }) => (
            <button key={key} className={`tab-btn ${tab === key ? "active" : ""}`}
              onClick={() => { setTab(key); if (key !== "add") resetForm(); setMobileMenuOpen(false); }}
              style={{ position: "relative" }}>
              {icon} {label}
              {badge > 0 && <span style={{ marginLeft: 4, background: "#ef4444", color: "#fff", borderRadius: 99, fontSize: 10, fontWeight: 800, padding: "1px 6px" }}>{badge}</span>}
            </button>
          ))}
        </div>
        <button className="mobile-menu-btn" onClick={() => setMobileMenuOpen(o => !o)}>☰ เมนู</button>
      </div>

      {mobileMenuOpen && (
        <div className="mobile-tab-menu">
          {TABS.map(({ key, icon, label, badge }) => (
            <button key={key} className={`mobile-tab-item ${tab === key ? "active" : ""}`}
              onClick={() => { setTab(key); if (key !== "add") resetForm(); setMobileMenuOpen(false); }}>
              <span className="mobile-tab-icon">{icon}</span>
              <span>{label}{badge > 0 && <span style={{ marginLeft: 6, background: "#ef4444", color: "#fff", borderRadius: 99, fontSize: 10, fontWeight: 800, padding: "1px 6px" }}>{badge}</span>}</span>
            </button>
          ))}
        </div>
      )}

      {/* ── DASHBOARD ── */}
      {tab === "dashboard" && <>
        <div className="stats-grid">
          {[
            { icon: "💰", val: `฿${revenue.toLocaleString()}`, label: "ยอดขายรวม", p: false },
            { icon: "🛒", val: orders.length, label: "ออร์เดอร์ทั้งหมด", p: false },
            { icon: "⚡", val: pendingTrade, label: "รอเทรด", p: pendingTrade > 0 },
            { icon: "💳", val: pendingTopup, label: "รอตรวจสลิป", p: pendingTopup > 0 },
            { icon: "🎮", val: pendingGame, label: "รอเติมเกม", p: pendingGame > 0 },
          ].map((s, i) => (
            <div key={i} className={`stat-card ${s.p ? "pending" : ""}`}>
              <div className="stat-icon">{s.icon}</div>
              <div className="stat-val">{s.val}</div>
              <div className="stat-label">{s.label}</div>
            </div>
          ))}
        </div>

        <div className="section-title" style={{ marginTop: 8 }}>🔔 กิจกรรมล่าสุด</div>
        <div style={{ display: "flex", flexDirection: "column", gap: 8, marginBottom: 24 }}>
          {[
            ...orders.slice(0, 5).map(o => ({
              ts: o.createdAt?.seconds || 0,
              el: <div key={"o" + o.id} style={{ display: "flex", alignItems: "center", gap: 10, background: "var(--sf2)", borderRadius: 10, padding: "10px 14px", border: "1px solid var(--bdr2)" }}>
                <span style={{ fontSize: 20 }}>🛒</span>
                <div style={{ flex: 1 }}>
                  <span style={{ fontWeight: 700, color: "var(--tx)" }}>{o.buyerName}</span>
                  <span style={{ color: "var(--tx3)", fontSize: 12 }}> ซื้อ </span>
                  <span style={{ color: "var(--p)", fontWeight: 700 }}>{o.productName}</span>
                </div>
                <div style={{ textAlign: "right" }}>
                  <span style={{ color: "#a855f7", fontWeight: 800, fontFamily: "Rajdhani,sans-serif" }}>฿{o.price?.toLocaleString()}</span>
                  <br />
                  <span style={{ fontSize: 10, padding: "1px 6px", borderRadius: 10, background: o.tradeStatus === "done" ? "rgba(16,185,129,0.15)" : "rgba(245,158,11,0.15)", color: o.tradeStatus === "done" ? "#10b981" : "#f59e0b" }}>
                    {o.tradeStatus === "done" ? "✅ เทรดแล้ว" : "⏳ รอเทรด"}
                  </span>
                </div>
              </div>
            })),
            ...topups.slice(0, 5).map(t => ({
              ts: t.createdAt?.seconds || 0,
              el: <div key={"t" + t.id} style={{ display: "flex", alignItems: "center", gap: 10, background: "var(--sf2)", borderRadius: 10, padding: "10px 14px", border: "1px solid var(--bdr2)" }}>
                <span style={{ fontSize: 20 }}>💳</span>
                <div style={{ flex: 1 }}><span style={{ fontWeight: 700, color: "var(--tx)" }}>{t.userName}</span><span style={{ color: "var(--tx3)", fontSize: 12 }}> เติมเงิน</span></div>
                <div style={{ textAlign: "right" }}>
                  <span style={{ color: "#f59e0b", fontWeight: 800, fontFamily: "Rajdhani,sans-serif" }}>฿{t.amount?.toLocaleString()}</span>
                  <br />
                  <span className={`status-badge ${t.status}`} style={{ fontSize: 10 }}>{t.status === "pending" ? "⏳ รอตรวจ" : t.status === "approved" ? "✅ อนุมัติ" : "❌"}</span>
                </div>
              </div>
            })),
          ].sort((a, b) => b.ts - a.ts).slice(0, 8).map(item => item.el)}
          {orders.length === 0 && topups.length === 0 && <div className="empty-state">ยังไม่มีกิจกรรม</div>}
        </div>

        <div className="chart-wrap">
          <div className="chart-title">📈 ยอดขาย 7 วันล่าสุด</div>
          <div className="bar-chart">
            {chartData.map((d, i) => (
              <div key={i} className="bar-col">
                <div className="bar-val">{d.total > 0 ? `฿${d.total}` : ""}</div>
                <div className="bar-bar" style={{ height: `${(d.total / maxBar) * 100}%` }} />
                <div className="bar-label">{d.label}</div>
              </div>
            ))}
          </div>
        </div>
      </>}

      {tab === "queue" && (
        <AdminQueuePanel
          user={user}
          userDoc={userDoc}
          orders={orders}
          topups={topups}
          gameReqs={topupGameReqs}
          onApproveTopup={approve}
          onRejectTopup={reject}
          onApproveGame={approveGame}
          onRejectGame={rejectGame}
          onMarkTradeDone={markTradeDone}
        />
      )}

      {/* ── PRODUCTS ── */}
      {tab === "products" && (
        <div className="table-wrap">
          <table className="data-table">
            <thead><tr>{["ชื่อสินค้า", "หมวดหมู่", "ราคา", "สต็อก", "จัดการ"].map(h => <th key={h}>{h}</th>)}</tr></thead>
            <tbody>
              {products.map(p => (
                <tr key={p.id}>
                  <td><strong>{p.name}</strong></td>
                  <td><span className="cat-chip">{GICONS[p.category]} {p.category}</span></td>
                  <td><span className="price-cell">฿{p.price?.toLocaleString()}</span></td>
                  <td><span className={p.stock > 0 ? "green" : "red"}>{p.stock}</span></td>
                  <td><button className="btn-edit" onClick={() => startEdit(p)}>✏️</button><button className="btn-del" onClick={() => delProd(p.id)}>🗑</button></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* ── ORDERS ── */}
      {tab === "orders" && (
        <div>
          {/* คิวรอเทรด */}
          {pendingTrade > 0 && (
            <div style={{ marginBottom: 24 }}>
              <div className="section-title" style={{ color: "#f59e0b" }}>⚡ รอเทรดในเกม ({pendingTrade} รายการ)</div>
              <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
                {orders.filter(o => !o.tradeStatus || o.tradeStatus === "pending").map(o => (
                  <div key={o.id} style={{ background: "var(--sf2)", borderRadius: 14, padding: "16px 18px", border: "1.5px solid rgba(245,158,11,0.35)" }}>
                    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", marginBottom: 10 }}>
                      <div>
                        <div style={{ fontWeight: 800, fontSize: 15, color: "var(--tx)" }}>🛒 {o.productName}</div>
                        <div style={{ fontSize: 12, color: "var(--tx3)", marginTop: 2 }}>👤 <strong>{o.buyerName}</strong> · {o.buyerEmail}</div>
                      </div>
                      <span style={{ fontSize: 18, fontWeight: 800, color: "#a855f7", fontFamily: "Rajdhani,sans-serif" }}>฿{o.price?.toLocaleString()}</span>
                    </div>
                    <div style={{ display: "grid", gridTemplateColumns: "auto 1fr", gap: "4px 12px", fontSize: 12, marginBottom: 12 }}>
                      <span style={{ color: "var(--tx3)" }}>🔑 รหัส:</span>
                      <code style={{ background: "var(--sf3)", padding: "2px 8px", borderRadius: 6, color: "var(--p)", fontSize: 12 }}>{o.key}</code>
                      <span style={{ color: "var(--tx3)" }}>📋 REF:</span>
                      <span style={{ color: "var(--tx2)" }}>{o.ref}</span>
                      <span style={{ color: "var(--tx3)" }}>🗓 เวลา:</span>
                      <span style={{ color: "var(--tx3)" }}>{fmtDate(o.createdAt) || "—"}</span>
                    </div>
                    <button onClick={() => markTradeDone(o)}
                      style={{ width: "100%", padding: "11px", borderRadius: 10, background: "linear-gradient(135deg,#065f46,#10b981)", border: "none", color: "#fff", fontSize: 14, fontWeight: 700, fontFamily: "Kanit,sans-serif", cursor: "pointer" }}>
                      ✅ เทรดเสร็จแล้ว — กดเพื่อแจ้ง User
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* ตารางทั้งหมด */}
          <div className="section-title">📋 ออร์เดอร์ทั้งหมด</div>
          <div className="table-wrap">
            {orders.length === 0 ? <div className="empty-state">ยังไม่มีออร์เดอร์</div> : (
              <table className="data-table">
                <thead><tr>{["สินค้า", "ผู้ซื้อ", "ราคา", "REF", "รหัสเกม", "สถานะเทรด", "ผู้เทรด", "เวลา"].map(h => <th key={h}>{h}</th>)}</tr></thead>
                <tbody>
                  {orders.map(o => (
                    <tr key={o.id}>
                      <td><strong>{o.productName}</strong></td>
                      <td>{o.buyerName}</td>
                      <td><span className="price-cell">฿{o.price?.toLocaleString()}</span></td>
                      <td><span style={{ color: "var(--p)", fontSize: 11 }}>{o.ref}</span></td>
                      <td><span className="key-cell">{o.key}</span></td>
                      <td>
                        <span style={{ fontSize: 11, padding: "3px 10px", borderRadius: 12, fontWeight: 700, background: o.tradeStatus === "done" ? "rgba(16,185,129,0.15)" : "rgba(245,158,11,0.15)", color: o.tradeStatus === "done" ? "#10b981" : "#f59e0b" }}>
                          {o.tradeStatus === "done" ? "✅ เทรดแล้ว" : "⏳ รอเทรด"}
                        </span>
                      </td>
                      <td><span style={{ fontSize: 11, color: o.tradedBy ? "#10b981" : "var(--tx3)" }}>{o.tradedBy || "—"}</span></td>
                      <td><span className="muted">{fmtDate(o.createdAt) || "—"}</span></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </div>
      )}

      {/* ── TOPUPS ── */}
      {tab === "topups" && (
        <div style={{ paddingBottom: 32 }}>
          {pendingTopup > 0 && (
            <div style={{ marginBottom: 14, padding: "10px 16px", background: "rgba(245,158,11,0.08)", borderRadius: 10, border: "1px solid rgba(245,158,11,0.3)", fontSize: 13, color: "#f59e0b", fontWeight: 700 }}>
              ⏳ รอตรวจสลิป {pendingTopup} รายการ — กด ✅ อนุมัติ หรือ ❌ ปฏิเสธ
            </div>
          )}
          {topups.length === 0 ? <div className="empty-state">ยังไม่มีรายการ</div> : (
            <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
              {topups.map(t => (
                <div key={t.id} style={{
                  background: "var(--sf2)", borderRadius: 14, padding: "14px 16px",
                  border: `1.5px solid ${t.status === "pending" ? "rgba(245,158,11,0.45)" : t.status === "approved" ? "rgba(16,185,129,0.3)" : "rgba(239,68,68,0.3)"}`
                }}>
                  {/* row 1: user info + amount + status */}
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", marginBottom: 10, gap: 8 }}>
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div style={{ fontWeight: 800, fontSize: 14, color: "var(--tx)" }}>👤 {t.userName}</div>
                      <div style={{ fontSize: 11, color: "var(--tx3)", marginTop: 2 }}>{t.email}</div>
                    </div>
                    <div style={{ textAlign: "right", flexShrink: 0 }}>
                      <div style={{ fontWeight: 800, color: "#f59e0b", fontFamily: "Rajdhani,sans-serif", fontSize: 18 }}>฿{t.amount?.toLocaleString()}</div>
                      <span style={{
                        fontSize: 10, padding: "2px 8px", borderRadius: 20, fontWeight: 700,
                        background: t.status === "pending" ? "rgba(245,158,11,0.15)" : t.status === "approved" ? "rgba(16,185,129,0.15)" : "rgba(239,68,68,0.15)",
                        color: t.status === "pending" ? "#f59e0b" : t.status === "approved" ? "#10b981" : "#ef4444"
                      }}>
                        {t.status === "pending" ? "⏳ รอตรวจ" : t.status === "approved" ? "✅ อนุมัติแล้ว" : "❌ ปฏิเสธ"}
                      </span>
                    </div>
                  </div>

                  {/* row 2: slip + meta */}
                  <div style={{ display: "flex", gap: 12, alignItems: "flex-start", marginBottom: t.status === "pending" ? 12 : 0 }}>
                    {t.slipImage && (
                      <img src={t.slipImage} alt="slip" onClick={() => window.open(t.slipImage)}
                        style={{ width: 72, height: 72, objectFit: "cover", borderRadius: 8, border: "1px solid var(--bdr2)", cursor: "zoom-in", flexShrink: 0 }} />
                    )}
                    <div style={{ fontSize: 12, color: "var(--tx3)", lineHeight: 1.7 }}>
                      <div>🗓 {fmtDate(t.createdAt) || "—"}</div>
                      {t.payChannel && (
                        <div style={{ fontWeight: 700, color: t.payChannel === "truemoney" ? "#f97316" : "#a855f7" }}>
                          {t.payChannel === "truemoney" ? "🔴 TrueMoney Wallet" : "🏦 โอนธนาคาร"}
                        </div>
                      )}
                      {(t.approvedByName || t.rejectedByName) && (
                        <div style={{ color: t.status === "approved" ? "#10b981" : "#ef4444", fontWeight: 700 }}>
                          👤 {t.status === "approved" ? `อนุมัติโดย: ${t.approvedByName}` : `ปฏิเสธโดย: ${t.rejectedByName}`}
                        </div>
                      )}
                    </div>
                  </div>

                  {/* row 3: action buttons — only when pending */}
                  {t.status === "pending" && (
                    <div style={{ display: "flex", gap: 8 }}>
                      <button onClick={() => approve(t)}
                        style={{ flex: 1, padding: "11px", borderRadius: 8, background: "linear-gradient(135deg,#065f46,#10b981)", border: "none", color: "#fff", fontSize: 14, fontWeight: 700, fontFamily: "Kanit,sans-serif", cursor: "pointer" }}>
                        ✅ อนุมัติ
                      </button>
                      <button onClick={() => reject(t)}
                        style={{ flex: 1, padding: "11px", borderRadius: 8, background: "rgba(239,68,68,0.15)", border: "1.5px solid #ef4444", color: "#ef4444", fontSize: 14, fontWeight: 700, fontFamily: "Kanit,sans-serif", cursor: "pointer" }}>
                        ❌ ปฏิเสธ
                      </button>
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* ── TOPUP GAME REQUESTS ── */}
      {tab === "topupgame_req" && (
        <div style={{ paddingBottom: 32 }}>
          <div style={{ marginBottom: 12, fontSize: 13, color: "var(--tx2)", fontWeight: 600 }}>
            🎮 คำขอเติมเกมทั้งหมด {pendingGame > 0 && <span style={{ color: "#f59e0b" }}>({pendingGame} รอดำเนินการ)</span>}
          </div>
          {topupGameReqs.length === 0 ? <div className="empty-state">ยังไม่มีคำขอ</div> : (
            <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
              {topupGameReqs.map(t => (
                <div key={t.id} style={{ background: "var(--sf2)", borderRadius: 14, padding: "14px 16px", border: `1.5px solid ${t.status === "pending" ? "rgba(245,158,11,0.4)" : t.status === "approved" ? "rgba(16,185,129,0.3)" : "rgba(239,68,68,0.3)"}` }}>
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", marginBottom: 10, gap: 8 }}>
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div style={{ fontWeight: 800, fontSize: 14, color: "var(--tx)" }}>🎮 {t.gameName}</div>
                      <div style={{ fontSize: 12, color: "var(--tx3)", marginTop: 2 }}>👤 {t.userName} · {t.email}</div>
                    </div>
                    <div style={{ textAlign: "right", flexShrink: 0 }}>
                      <div style={{ fontWeight: 800, color: "#a855f7", fontFamily: "Rajdhani,sans-serif", fontSize: 16 }}>฿{(t.price || t.amount)?.toLocaleString()}</div>
                      <span style={{
                        fontSize: 10, padding: "2px 8px", borderRadius: 20, fontWeight: 700,
                        background: t.status === "pending" ? "rgba(245,158,11,0.15)" : t.status === "approved" ? "rgba(16,185,129,0.15)" : "rgba(239,68,68,0.15)",
                        color: t.status === "pending" ? "#f59e0b" : t.status === "approved" ? "#10b981" : "#ef4444"
                      }}>
                        {t.status === "pending" ? "⏳ รอ" : t.status === "approved" ? "✅ เสร็จ" : "❌ ปฏิเสธ"}
                      </span>
                    </div>
                  </div>
                  <div style={{ background: "var(--sf3)", borderRadius: 8, padding: "8px 12px", marginBottom: t.status === "pending" ? 10 : 0, fontSize: 12 }}>
                    <div>🆔 Game ID: <code style={{ color: "var(--p)" }}>{t.gameId}{t.server ? " | " + t.server : ""}</code></div>
                    {t.packageLabel && <div style={{ marginTop: 3, color: "var(--tx3)" }}>📦 แพ็คเกจ: {t.packageLabel}</div>}
                    <div style={{ marginTop: 3, color: "var(--tx3)" }}>🗓 {fmtDate(t.createdAt) || "—"}</div>
                    {(t.approvedByName || t.rejectedByName) && (
                      <div style={{ marginTop: 3, color: t.status === "approved" ? "#10b981" : "#ef4444", fontWeight: 700 }}>
                        👤 {t.status === "approved" ? `อนุมัติโดย: ${t.approvedByName}` : `ปฏิเสธโดย: ${t.rejectedByName}`}
                      </div>
                    )}
                  </div>
                  {t.status === "pending" && (
                    <div style={{ display: "flex", gap: 8 }}>
                      <button onClick={() => approveGame(t)}
                        style={{ flex: 1, padding: "10px", borderRadius: 8, background: "linear-gradient(135deg,#065f46,#10b981)", border: "none", color: "#fff", fontSize: 13, fontWeight: 700, fontFamily: "Kanit,sans-serif", cursor: "pointer" }}>
                        ✅ อนุมัติ
                      </button>
                      <button onClick={() => rejectGame(t)}
                        style={{ flex: 1, padding: "10px", borderRadius: 8, background: "rgba(239,68,68,0.15)", border: "1.5px solid #ef4444", color: "#ef4444", fontSize: 13, fontWeight: 700, fontFamily: "Kanit,sans-serif", cursor: "pointer" }}>
                        ❌ ปฏิเสธ
                      </button>
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* PLACEHOLDER_AFTER_TOPUPGAME */}

      {/* ── SALES HISTORY ── */}
      {tab === "sales_history" && (
        <div style={{ paddingBottom: 32 }}>
          {/* summary row */}
          <div style={{ display: "grid", gridTemplateColumns: "repeat(3,1fr)", gap: 12, marginBottom: 20 }}>
            {[
              { icon: "🛒", label: "ออร์เดอร์ทั้งหมด", val: orders.length, color: "#a855f7" },
              { icon: "💰", label: "ยอดขายรวม", val: `฿${revenue.toLocaleString()}`, color: "#10b981" },
              { icon: "⚡", label: "รอเทรด", val: pendingTrade, color: "#f59e0b" },
            ].map(s => (
              <div key={s.label} style={{ background: "var(--sf2)", borderRadius: 12, padding: "14px 12px", textAlign: "center", border: "1px solid var(--bdr2)" }}>
                <div style={{ fontSize: 24, marginBottom: 4 }}>{s.icon}</div>
                <div style={{ fontSize: 11, color: "var(--tx3)", marginBottom: 2 }}>{s.label}</div>
                <div style={{ fontSize: 16, fontWeight: 800, color: s.color, fontFamily: "Rajdhani,sans-serif" }}>{s.val}</div>
              </div>
            ))}
          </div>

          {/* ออร์เดอร์รอเทรด */}
          {pendingTrade > 0 && (
            <div style={{ marginBottom: 20 }}>
              <div className="section-title" style={{ color: "#f59e0b", marginBottom: 10 }}>⚡ รอเทรดในเกม ({pendingTrade} รายการ)</div>
              <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
                {orders.filter(o => !o.tradeStatus || o.tradeStatus === "pending").map(o => (
                  <div key={o.id} style={{ background: "var(--sf2)", borderRadius: 12, padding: "14px 16px", border: "1.5px solid rgba(245,158,11,0.4)" }}>
                    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", marginBottom: 8 }}>
                      <div>
                        <div style={{ fontWeight: 800, fontSize: 14, color: "var(--tx)" }}>🛒 {o.productName}</div>
                        <div style={{ fontSize: 12, color: "var(--tx3)", marginTop: 2 }}>👤 {o.buyerName} · {o.buyerEmail}</div>
                      </div>
                      <span style={{ fontSize: 16, fontWeight: 800, color: "#a855f7", fontFamily: "Rajdhani,sans-serif" }}>฿{o.price?.toLocaleString()}</span>
                    </div>
                    <div style={{ display: "grid", gridTemplateColumns: "auto 1fr", gap: "3px 10px", fontSize: 12, marginBottom: 10 }}>
                      <span style={{ color: "var(--tx3)" }}>🔑 รหัส:</span>
                      <code style={{ background: "var(--sf3)", padding: "1px 6px", borderRadius: 5, color: "var(--p)", fontSize: 11 }}>{o.key}</code>
                      <span style={{ color: "var(--tx3)" }}>📋 REF:</span>
                      <span style={{ color: "var(--tx2)", fontSize: 11 }}>{o.ref}</span>
                      <span style={{ color: "var(--tx3)" }}>🗓 เวลา:</span>
                      <span style={{ color: "var(--tx3)", fontSize: 11 }}>{fmtDate(o.createdAt) || "—"}</span>
                    </div>
                    <button onClick={() => markTradeDone(o)}
                      style={{ width: "100%", padding: "10px", borderRadius: 8, background: "linear-gradient(135deg,#065f46,#10b981)", border: "none", color: "#fff", fontSize: 13, fontWeight: 700, fontFamily: "Kanit,sans-serif", cursor: "pointer" }}>
                      ✅ เทรดเสร็จแล้ว — กดแจ้ง User
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* ตารางทั้งหมด */}
          <div className="section-title" style={{ marginBottom: 10 }}>📋 ประวัติออร์เดอร์ทั้งหมด ({orders.length} รายการ)</div>
          {orders.length === 0 ? <div className="empty-state">ยังไม่มีออร์เดอร์</div> : (
            <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
              {orders.map(o => (
                <div key={o.id} style={{ background: "var(--sf2)", borderRadius: 12, padding: "12px 16px", border: "1px solid var(--bdr2)", display: "flex", alignItems: "center", gap: 12, flexWrap: "wrap" }}>
                  <div style={{ flex: 1, minWidth: 140 }}>
                    <div style={{ fontWeight: 700, fontSize: 13, color: "var(--tx)" }}>{o.productName}</div>
                    <div style={{ fontSize: 11, color: "var(--tx3)", marginTop: 2 }}>👤 {o.buyerName}</div>
                  </div>
                  <div style={{ textAlign: "right", flexShrink: 0 }}>
                    <div style={{ fontWeight: 800, color: "#a855f7", fontFamily: "Rajdhani,sans-serif" }}>฿{o.price?.toLocaleString()}</div>
                    <div style={{ fontSize: 10, color: "var(--tx3)" }}>{fmtDate(o.createdAt) || "—"}</div>
                  </div>
                  <span style={{
                    fontSize: 10, padding: "3px 10px", borderRadius: 20, fontWeight: 700,
                    background: o.tradeStatus === "done" ? "rgba(16,185,129,0.15)" : "rgba(245,158,11,0.15)",
                    color: o.tradeStatus === "done" ? "#10b981" : "#f59e0b"
                  }}>
                    {o.tradeStatus === "done" ? "✅ เทรดแล้ว" : "⏳ รอเทรด"}
                  </span>
                  {(!o.tradeStatus || o.tradeStatus === "pending") && (
                    <button onClick={() => markTradeDone(o)}
                      style={{ padding: "5px 12px", borderRadius: 8, background: "rgba(16,185,129,0.15)", border: "1px solid #10b981", color: "#10b981", fontSize: 11, fontWeight: 700, cursor: "pointer", fontFamily: "Kanit,sans-serif", whiteSpace: "nowrap" }}>
                      ✅ เทรดเสร็จ
                    </button>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {tab === "chat" && <AdminChatPanel user={user} userDoc={userDoc} chatCollection="chats" title="💬 แชทหลัก" />}
      {tab === "chat_game" && <AdminChatPanel user={user} userDoc={userDoc} chatCollection="topupgame_chats" title="🎮 แชทเกม" />}
      {tab === "users" && <AdminUsersPanel isSuperAdmin={true} />}
      {tab === "search" && <SearchPanel searchGameOnly={false} />}
      {tab === "game_packages" && (
        <div>
          <div style={{ display: "flex", justifyContent: "flex-end", marginBottom: 12 }}>
            <button className="btn-primary" style={{ fontSize: 13, padding: "9px 20px", background: "linear-gradient(135deg,#065f46,#10b981)" }}
              onClick={() => setShowAdminTopup(true)}>
              🎁 Admin เติมเกมให้ลูกค้า
            </button>
          </div>
          <AdminGamePackageManager showToast={showToast} />
        </div>
      )}

      {tab === "add" && (
        <div className="add-form">
          <div className="form-title">{editP ? "✏️ แก้ไขสินค้า" : "➕ เพิ่มสินค้าใหม่"}</div>
          <div className="form-grid">
            <div className="form-group"><label>ชื่อสินค้า *</label><input value={form.name} onChange={e => setForm({ ...form, name: e.target.value })} placeholder="เช่น Elden Ring" /></div>
            <div className="form-group"><label>หมวดหมู่ *</label><input value={form.category} onChange={e => setForm({ ...form, category: e.target.value })} placeholder="เช่น Steam, Mobile, Other" list="cat-suggestions" /><datalist id="cat-suggestions">{Array.from(new Set(products.map(p => p.category).filter(Boolean))).map(c => <option key={c} value={c} />)}</datalist></div>
            <div className="form-group"><label>ราคา (฿) *</label><input type="number" min="1" value={form.price} onChange={e => setForm({ ...form, price: e.target.value })} placeholder="890" /></div>
            <div className="form-group"><label>จำนวนสต็อก *</label><input type="number" min="0" value={form.stock} onChange={e => setForm({ ...form, stock: e.target.value })} placeholder="10" /></div>
          </div>
          <div className="form-group"><label>URL รูปภาพ</label><input value={form.image} onChange={e => setForm({ ...form, image: e.target.value })} placeholder="https://..." /></div>
          <div className="form-group"><label>คำอธิบาย</label><input value={form.description} onChange={e => setForm({ ...form, description: e.target.value })} placeholder="อธิบายสั้นๆ" /></div>
          <div className="form-actions">
            <button className="btn-primary" onClick={saveProd}>{editP ? "💾 บันทึก" : "➕ เพิ่มสินค้า"}</button>
            {editP && <button className="btn-ghost" onClick={() => { resetForm(); setTab("products"); }}>ยกเลิก</button>}
          </div>
        </div>
      )}

      <Toast t={toast} />
      {confirmModal}
      {showAdminTopup && <AdminTopupGameModal user={user} userDoc={userDoc} onClose={() => setShowAdminTopup(false)} showToast={showToast} />}
    </div>
  );
}

function GameAdminPage({ user, userDoc, onBack }) {
  const [tab, setTab] = useState("topups");
  const [topupGameReqs, setTopupGameReqs] = useState([]);
  const [topups, setTopups] = useState([]);
  const [unreadGame, setUnreadGame] = useState(0);
  const [unreadShop, setUnreadShop] = useState(0);
  const [toast, showToast] = useToast();
  const [confirm, confirmModal] = useConfirm();
  const [showAdminTopup, setShowAdminTopup] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  useEffect(() => {
    const u1 = onSnapshot(query(collection(db, "topupgame_requests"), orderBy("createdAt", "desc")), snap => setTopupGameReqs(snap.docs.map(d => ({ id: d.id, ...d.data() }))));
    const u2 = onSnapshot(collection(db, "topupgame_chats"), snap => setUnreadGame(snap.docs.filter(d => d.data().unreadAdmin && !d.data().archived).length));
    const u3 = onSnapshot(query(collection(db, "topups"), orderBy("createdAt", "desc")), snap => setTopups(snap.docs.map(d => ({ id: d.id, ...d.data() }))));
    const u4 = onSnapshot(collection(db, "chats"), snap => setUnreadShop(snap.docs.filter(d => d.data().unreadAdmin && !d.data().archived && !d.data().deleted).length));
    return () => { u1(); u2(); u3(); u4(); };
  }, []);

  const pendingGame = topupGameReqs.filter(t => t.status === "pending").length;
  const pendingTopups = topups.filter(t => t.status === "pending").length;

  // แจ้ง user ผ่านแชท
  const notifyUser = async (uid, msg, userEmail = "", userName = "", targetChatId = null, chatCol = "chats") => {
    try {
      let chatId = targetChatId;
      // ถ้าไม่มี chatId → ค้นหาแชทที่มีอยู่แล้วของ uid นี้
      if (!chatId) {
        const existingSnap = await getDocs(query(collection(db, chatCol), where("uid", "==", uid)));
        if (!existingSnap.empty) {
          const sorted = existingSnap.docs.sort((a, b) => (b.data().updatedAt?.seconds || 0) - (a.data().updatedAt?.seconds || 0));
          chatId = sorted[0].id;
        }
      }
      if (!chatId) chatId = `support_${uid}`;
      const chatRef = doc(db, chatCol, chatId);
      const snap = await getDoc(chatRef);
      if (!snap.exists()) {
        await setDoc(chatRef, {
          chatId, uid, userName: userName || userEmail || uid,
          email: userEmail, type: "support", productName: "ติดต่อทั่วไป", orderRef: "",
          lastMsg: msg.split("\n")[0], updatedAt: serverTimestamp(),
          unreadAdmin: false, unreadUser: true, archived: false, deleted: false
        });
      } else {
        await setDoc(chatRef, { lastMsg: msg.split("\n")[0], updatedAt: serverTimestamp(), unreadUser: true }, { merge: true });
      }
      await addDoc(collection(db, chatCol, chatId, "messages"), {
        text: msg, sender: "admin", senderName: userDoc?.displayName || "KEYSHOP Support",
        uid: user.uid, pinned: false, image: null, createdAt: serverTimestamp()
      });
    } catch (e) { console.error("notifyUser error:", e); }
  };

  // อนุมัติสลิป + เพิ่ม balance
  const approve = async t => {
    const ok5 = await confirm({ title: "✅ อนุมัติการเติมเงิน", message: `เติมเงิน ฿${t.amount?.toLocaleString()} ให้ ${t.userName}\n\nยืนยันว่าสลิปถูกต้องแล้ว?`, confirmText: "✅ อนุมัติ", cancelText: "ยกเลิก", type: "success" });
    if (!ok5) return;
    try {
      const uRef = doc(db, "users", t.uid);
      const uSnap = await getDoc(uRef);
      if (uSnap.exists()) {
        await updateDoc(uRef, { balance: Number(uSnap.data().balance || 0) + Number(t.amount) });
      } else {
        const qs = await getDocs(query(collection(db, "users"), where("uid", "==", t.uid)));
        if (!qs.empty) await updateDoc(doc(db, "users", qs.docs[0].id), { balance: Number(qs.docs[0].data().balance || 0) + Number(t.amount) });
        else {
          const qe = await getDocs(query(collection(db, "users"), where("email", "==", t.email)));
          if (!qe.empty) await updateDoc(doc(db, "users", qe.docs[0].id), { balance: Number(qe.docs[0].data().balance || 0) + Number(t.amount) });
          else { showToast("❌ ไม่พบ user", "error"); return; }
        }
      }
      const adminName = userDoc?.displayName || user.email?.split("@")[0] || "Admin";
      await updateDoc(doc(db, "topups", t.id), { status: "approved", approvedAt: serverTimestamp(), approvedBy: user.uid, approvedByName: adminName });
      await notifyUser(t.uid, `✅ เติมเงิน ฿${t.amount?.toLocaleString()} สำเร็จแล้ว!\n💰 ยอดเงินได้รับการอัปเดตแล้ว ตรวจสอบยอดคงเหลือได้เลยครับ 😊\n👤 อนุมัติโดย: ${adminName}`, t.email || "", t.userName || "", t.chatId || null, "chats");
      showToast(`✅ อนุมัติ ฿${t.amount?.toLocaleString()} ให้ ${t.userName}`);
    } catch (e) { showToast("Error: " + e.message, "error"); console.error("approve error:", e); }
  };

  const reject = async t => {
    const ok6 = await confirm({ title: "❌ ปฏิเสธสลิปนี้?", message: `ปฏิเสธสลิปเติมเงิน ฿${t.amount?.toLocaleString()} ของ ${t.userName}\n\nระบบจะแจ้งลูกค้าทันที`, confirmText: "❌ ปฏิเสธ", cancelText: "ยกเลิก", type: "danger" });
    if (!ok6) return;
    try {
      const adminName = userDoc?.displayName || user.email?.split("@")[0] || "Admin";
      await updateDoc(doc(db, "topups", t.id), { status: "rejected", rejectedAt: serverTimestamp(), rejectedBy: user.uid, rejectedByName: adminName });
      await notifyUser(t.uid, `❌ สลิปเติมเงิน ฿${t.amount?.toLocaleString()} ไม่ผ่านการตรวจสอบ\nกรุณาติดต่อ admin หากมีข้อสงสัย 🙏\n👤 ตรวจสอบโดย: ${adminName}`, t.email || "", t.userName || "", t.chatId || null, "chats");
      showToast("ปฏิเสธแล้ว · แจ้งผู้ใช้แล้ว");
    } catch (e) { showToast("Error: " + e.message, "error"); console.error("reject error:", e); }
  };

  const approveGame = async t => {
    const ok7 = await confirm({ title: "✅ อนุมัติเติมเกม", message: `${t.gameName} · ${t.packageLabel}\n👤 ${t.userName}\n💰 หักเงิน ฿${(t.price || t.amount)?.toLocaleString()}`, confirmText: "✅ อนุมัติ & หักเงิน", cancelText: "ยกเลิก", type: "success" });
    if (!ok7) return;
    try {
      // หักเงิน user ก่อน เมื่อ admin อนุมัติ
      const uRef = doc(db, "users", t.uid);
      const uSnap = await getDoc(uRef);
      if (uSnap.exists()) {
        const cur = uSnap.data().balance || 0;
        if (cur < (t.price || t.amount || 0)) { showToast(`❌ ยอดเงิน user ไม่พอ (มี ฿${cur})`, "error"); return; }
        await updateDoc(uRef, { balance: Number(cur) - Number(t.price || t.amount || 0) });
      } else {
        const qs = await getDocs(query(collection(db, "users"), where("email", "==", t.email)));
        if (!qs.empty) {
          const cur = qs.docs[0].data().balance || 0;
          if (cur < (t.price || t.amount || 0)) { showToast(`❌ ยอดเงิน user ไม่พอ (มี ฿${cur})`, "error"); return; }
          await updateDoc(doc(db, "users", qs.docs[0].id), { balance: Number(cur) - Number(t.price || t.amount || 0) });
        } else { showToast("❌ ไม่พบ user ในระบบ", "error"); return; }
      }
      const adminName = userDoc?.displayName || user.email?.split("@")[0] || "Admin";
      await updateDoc(doc(db, "topupgame_requests", t.id), { status: "approved", approvedBy: user.uid, approvedByName: adminName, approvedAt: serverTimestamp() });
      await notifyUser(t.uid, `✅ อนุมัติคำขอเติมเกม "${t.gameName}" แล้ว!\n📦 แพ็คเกจ: ${t.packageLabel}\n🆔 ID: ${t.gameId}\n💰 หักเงิน ฿${(t.price || t.amount)?.toLocaleString()}\n📋 REF: ${t.ref}\n👤 อนุมัติโดย: ${adminName}\n\nทีมงานกำลังดำเนินการเติมให้นะครับ 😊`, t.email || "", t.userName || "", t.chatId || null, "topupgame_chats");
      showToast(`✅ อนุมัติ ${t.gameName} — หักเงิน ฿${(t.price || t.amount)?.toLocaleString()} แล้ว`);
    } catch (e) { showToast("Error: " + e.message, "error"); console.error("approveGame error:", e); }
  };
  const rejectGame = async t => {
    const ok8 = await confirm({ title: "❌ ปฏิเสธคำขอเติมเกม", message: `${t.gameName} · ${t.packageLabel}\n👤 ${t.userName}\n\nระบบจะแจ้งลูกค้าทันที`, confirmText: "❌ ปฏิเสธ", cancelText: "ยกเลิก", type: "danger" });
    if (!ok8) return;
    const adminName = userDoc?.displayName || user.email?.split("@")[0] || "Admin";
    await updateDoc(doc(db, "topupgame_requests", typeof t === "string" ? t : t.id), { status: "rejected", rejectedBy: user.uid, rejectedByName: adminName, rejectedAt: serverTimestamp() });
    if (typeof t !== "string") await notifyUser(t.uid, `❌ คำขอเติมเกม "${t.gameName}" ไม่ผ่านการอนุมัติ\nกรุณาติดต่อทีมงานหากมีข้อสงสัย 🙏\n👤 ตรวจสอบโดย: ${adminName}`, t.email || "", t.userName || "", t.chatId || null, "topupgame_chats");
    showToast("ปฏิเสธแล้ว · แจ้ง user แล้ว");
  };

  const TABS = [
    { key: "queue", icon: "⏳", label: "คิวรอ", badge: pendingTopups + pendingGame },
    { key: "topups", icon: "💳", label: "สลิปเติมเงิน", badge: pendingTopups },
    { key: "topupgame_req", icon: "🎮", label: "คำขอเติมเกม", badge: pendingGame },
    { key: "game_packages", icon: "🗂️", label: "จัดการเกม" },
    { key: "chat_shop", icon: "💬", label: "แชทหลัก", badge: unreadShop },
    { key: "chat_game", icon: "🎮", label: "แชทเติมเกม", badge: unreadGame },
    { key: "search", icon: "🔍", label: "ค้นหา" },
  ];

  return <div className="admin-page">
    <div className="admin-header">
      <div style={{ display: "flex", alignItems: "center", gap: 12, flexWrap: "wrap" }}>
        <button className="back-btn" onClick={onBack}>← กลับ</button>
        <div><div className="admin-title">🎮 Game Admin Panel</div><div className="admin-sub">KEYSHOP · จัดการสลิปเติมเงิน & เติมเกม</div></div>
      </div>
      <div className="tab-bar desktop-tabs">{TABS.map(({ key, icon, label, badge }) => <button key={key} className={`tab-btn ${tab === key ? "active" : ""}`} onClick={() => { setTab(key); setMobileMenuOpen(false); }} style={{ position: "relative" }}>
        {icon} {label}{badge > 0 && <span style={{ marginLeft: 4, background: "#ef4444", color: "#fff", borderRadius: 99, fontSize: 10, fontWeight: 800, padding: "1px 6px", verticalAlign: "middle", boxShadow: "0 1px 4px rgba(239,68,68,0.6)" }}>{badge}</span>}
      </button>)}</div>
      <button className="mobile-menu-btn" onClick={() => setMobileMenuOpen(o => !o)}>☰ เมนู</button>
    </div>
    {mobileMenuOpen && <div className="mobile-tab-menu">{TABS.map(({ key, icon, label, badge }) => <button key={key} className={`mobile-tab-item ${tab === key ? "active" : ""}`} onClick={() => { setTab(key); setMobileMenuOpen(false); }}><span className="mobile-tab-icon">{icon}</span><span>{label}{badge > 0 && <span style={{ marginLeft: 6, background: "#ef4444", color: "#fff", borderRadius: 99, fontSize: 10, fontWeight: 800, padding: "1px 6px" }}>{badge}</span>}</span></button>)}</div>}

    {tab === "queue" && (
      <AdminQueuePanel
        user={user}
        userDoc={userDoc}
        orders={[]}
        topups={topups}
        gameReqs={topupGameReqs}
        onApproveTopup={approve}
        onRejectTopup={reject}
        onApproveGame={approveGame}
        onRejectGame={rejectGame}
        onMarkTradeDone={() => { }}
      />
    )}

    {tab === "topups" && <div style={{ paddingBottom: 32 }}>
      <div style={{ marginBottom: 14 }}>
        <div style={{ fontSize: 13, color: "var(--tx2)", fontWeight: 600 }}>
          💳 รายการสลิปเติมเงิน {pendingTopups > 0 && <span style={{ color: "#f59e0b", fontWeight: 700 }}>({pendingTopups} รอตรวจสอบ)</span>}
        </div>
      </div>
      {topups.length === 0 ? <div className="empty-state">ยังไม่มีรายการ</div> : (
        <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
          {topups.map(t => (
            <div key={t.id} style={{
              background: "var(--sf2)", borderRadius: 14, padding: "14px 16px",
              border: `1.5px solid ${t.status === "pending" ? "rgba(245,158,11,0.45)" : t.status === "approved" ? "rgba(16,185,129,0.3)" : "rgba(239,68,68,0.3)"}`
            }}>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", marginBottom: 10, gap: 8 }}>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ fontWeight: 800, fontSize: 14, color: "var(--tx)" }}>👤 {t.userName}</div>
                  <div style={{ fontSize: 11, color: "var(--tx3)", marginTop: 2 }}>{t.email}</div>
                </div>
                <div style={{ textAlign: "right", flexShrink: 0 }}>
                  <div style={{ fontWeight: 800, color: "#f59e0b", fontFamily: "Rajdhani,sans-serif", fontSize: 18 }}>฿{t.amount?.toLocaleString()}</div>
                  <span style={{
                    fontSize: 10, padding: "2px 8px", borderRadius: 20, fontWeight: 700,
                    background: t.status === "pending" ? "rgba(245,158,11,0.15)" : t.status === "approved" ? "rgba(16,185,129,0.15)" : "rgba(239,68,68,0.15)",
                    color: t.status === "pending" ? "#f59e0b" : t.status === "approved" ? "#10b981" : "#ef4444"
                  }}>
                    {t.status === "pending" ? "⏳ รอตรวจ" : t.status === "approved" ? "✅ อนุมัติแล้ว" : "❌ ปฏิเสธ"}
                  </span>
                </div>
              </div>
              <div style={{ display: "flex", gap: 12, alignItems: "flex-start", marginBottom: t.status === "pending" ? 12 : 0 }}>
                {t.slipImage && (
                  <img src={t.slipImage} alt="slip" onClick={() => window.open(t.slipImage)}
                    style={{ width: 72, height: 72, objectFit: "cover", borderRadius: 8, border: "1px solid var(--bdr2)", cursor: "zoom-in", flexShrink: 0 }} />
                )}
                <div style={{ fontSize: 12, color: "var(--tx3)", lineHeight: 1.7 }}>
                  <div>🗓 {fmtDate(t.createdAt) || "—"}</div>
                  {t.payChannel && (
                    <div style={{ fontWeight: 700, color: t.payChannel === "truemoney" ? "#f97316" : "#a855f7" }}>
                      {t.payChannel === "truemoney" ? "🔴 TrueMoney Wallet" : "🏦 โอนธนาคาร"}
                    </div>
                  )}
                  {(t.approvedByName || t.rejectedByName) && (
                    <div style={{ color: t.status === "approved" ? "#10b981" : "#ef4444", fontWeight: 700 }}>
                      👤 {t.status === "approved" ? `อนุมัติโดย: ${t.approvedByName}` : `ปฏิเสธโดย: ${t.rejectedByName}`}
                    </div>
                  )}
                </div>
              </div>
              {t.status === "pending" && (
                <div style={{ display: "flex", gap: 8 }}>
                  <button onClick={() => approve(t)}
                    style={{ flex: 1, padding: "11px", borderRadius: 8, background: "linear-gradient(135deg,#065f46,#10b981)", border: "none", color: "#fff", fontSize: 14, fontWeight: 700, fontFamily: "Kanit,sans-serif", cursor: "pointer" }}>
                    ✅ อนุมัติ
                  </button>
                  <button onClick={() => reject(t)}
                    style={{ flex: 1, padding: "11px", borderRadius: 8, background: "rgba(239,68,68,0.15)", border: "1.5px solid #ef4444", color: "#ef4444", fontSize: 14, fontWeight: 700, fontFamily: "Kanit,sans-serif", cursor: "pointer" }}>
                    ❌ ปฏิเสธ
                  </button>
                </div>
              )}
            </div>
          ))}
        </div>
      )}
    </div>}

    {tab === "topupgame_req" && <div style={{ paddingBottom: 32 }}>
      <div style={{ marginBottom: 12, fontSize: 13, color: "var(--tx2)", fontWeight: 600 }}>
        🎮 คำขอเติมเกม {pendingGame > 0 && <span style={{ color: "#f59e0b" }}>({pendingGame} รอดำเนินการ)</span>}
      </div>
      {topupGameReqs.length === 0 ? <div className="empty-state">ยังไม่มีคำขอ</div> :
        <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
          {topupGameReqs.map(t => (
            <div key={t.id} style={{ background: "var(--sf2)", borderRadius: 14, padding: "14px 16px", border: `1.5px solid ${t.status === "pending" ? "rgba(245,158,11,0.4)" : t.status === "approved" ? "rgba(16,185,129,0.3)" : "rgba(239,68,68,0.3)"}` }}>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", marginBottom: 10, gap: 8 }}>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ fontWeight: 800, fontSize: 14, color: "var(--tx)" }}>🎮 {t.gameName}</div>
                  <div style={{ fontSize: 12, color: "var(--tx3)", marginTop: 2 }}>👤 {t.userName} · {t.email}</div>
                </div>
                <div style={{ textAlign: "right", flexShrink: 0 }}>
                  <div style={{ fontWeight: 800, color: "#a855f7", fontFamily: "Rajdhani,sans-serif", fontSize: 16 }}>฿{(t.price || t.amount)?.toLocaleString()}</div>
                  <span style={{
                    fontSize: 10, padding: "2px 8px", borderRadius: 20, fontWeight: 700,
                    background: t.status === "pending" ? "rgba(245,158,11,0.15)" : t.status === "approved" ? "rgba(16,185,129,0.15)" : "rgba(239,68,68,0.15)",
                    color: t.status === "pending" ? "#f59e0b" : t.status === "approved" ? "#10b981" : "#ef4444"
                  }}>
                    {t.status === "pending" ? "⏳ รอ" : t.status === "approved" ? "✅ เสร็จ" : "❌"}
                  </span>
                </div>
              </div>
              <div style={{ background: "var(--sf3)", borderRadius: 8, padding: "8px 12px", marginBottom: t.status === "pending" ? 10 : 0, fontSize: 12 }}>
                <div>🆔 Game ID: <code style={{ color: "var(--p)" }}>{t.gameId}{t.server ? " | " + t.server : ""}</code></div>
                {t.packageLabel && <div style={{ marginTop: 3, color: "var(--tx3)" }}>📦 {t.packageLabel}</div>}
                <div style={{ marginTop: 3, color: "var(--tx3)" }}>🗓 {fmtDate(t.createdAt) || "—"}</div>
                {(t.approvedByName || t.rejectedByName) && (
                  <div style={{ marginTop: 3, color: t.status === "approved" ? "#10b981" : "#ef4444", fontWeight: 700 }}>
                    👤 {t.status === "approved" ? `อนุมัติโดย: ${t.approvedByName}` : `ปฏิเสธโดย: ${t.rejectedByName}`}
                  </div>
                )}
              </div>
              {t.status === "pending" && (
                <div style={{ display: "flex", gap: 8 }}>
                  <button onClick={() => approveGame(t)}
                    style={{ flex: 1, padding: "11px", borderRadius: 8, background: "linear-gradient(135deg,#065f46,#10b981)", border: "none", color: "#fff", fontSize: 14, fontWeight: 700, fontFamily: "Kanit,sans-serif", cursor: "pointer" }}>
                    ✅ อนุมัติ
                  </button>
                  <button onClick={() => rejectGame(t)}
                    style={{ flex: 1, padding: "11px", borderRadius: 8, background: "rgba(239,68,68,0.12)", border: "1.5px solid #ef4444", color: "#ef4444", fontSize: 14, fontWeight: 700, fontFamily: "Kanit,sans-serif", cursor: "pointer" }}>
                    ❌ ปฏิเสธ
                  </button>
                </div>
              )}
            </div>
          ))}
        </div>
      }
    </div>}

    {tab === "chat_shop" && <AdminChatPanel user={user} userDoc={userDoc} chatCollection="chats" title="💬 แชทหลัก" />}
    {tab === "chat_game" && <AdminChatPanel user={user} userDoc={userDoc} chatCollection="topupgame_chats" title="🎮 แชทเติมเกม" />}
    {tab === "search" && <SearchPanel searchGameOnly={true} />}
    {tab === "game_packages" && (
      <div>
        <div style={{ display: "flex", justifyContent: "flex-end", marginBottom: 12 }}>
          <button className="btn-primary" style={{ fontSize: 13, padding: "9px 20px", background: "linear-gradient(135deg,#065f46,#10b981)" }}
            onClick={() => setShowAdminTopup(true)}>
            🎁 Admin เติมเกมให้ลูกค้า
          </button>
        </div>
        <AdminGamePackageManager showToast={showToast} />
      </div>
    )}

    <Toast t={toast} />
    {confirmModal}
    {showAdminTopup && <AdminTopupGameModal user={user} userDoc={userDoc} onClose={() => setShowAdminTopup(false)} showToast={showToast} />}
  </div>;
}
// ─── ADMIN SECRET GATE ────────────────────────────────────────
function AdminSecretGate({ onPass, title = "Admin Access" }) {
  const [input, setInput] = useState(""); const [err, setErr] = useState(false);
  const tryPass = () => { if (input.trim() === ADMIN_SECRET) onPass(); else { setErr(true); setTimeout(() => setErr(false), 800); } };
  return <div className="secret-gate"><div className="secret-box">
    <div style={{ fontSize: 48, marginBottom: 16 }}>🔐</div>
    <div style={{ fontFamily: "Rajdhani,sans-serif", fontSize: 22, fontWeight: 800, color: "var(--tx)", marginBottom: 8 }}>{title}</div>
    <div style={{ fontSize: 13, color: "var(--tx3)", marginBottom: 24 }}>กรอก Secret Key</div>
    <div className="form-group"><PwInput value={input} onChange={e => setInput(e.target.value)} placeholder="Secret Key" onKeyDown={e => e.key === "Enter" && tryPass()} /></div>
    {err && <div style={{ color: "var(--err)", fontSize: 12, marginBottom: 12 }}>❌ Secret Key ไม่ถูกต้อง</div>}
    <button className="btn-primary btn-full" onClick={tryPass}>เข้าระบบ</button>
  </div></div>;
}

// ─── SHOP PAGE ────────────────────────────────────────────────
function ShopPage({ products, loading, user, userDoc, showToast, openTopUp, onOpenChat }) {
  const [cat, setCat] = useState("All"); const [search, setSearch] = useState(""); const [buy, setBuy] = useState(null);
  // สร้างหมวดหมู่จากสินค้าจริงใน Firestore
  const dynamicCats = ["All", ...Array.from(new Set(products.map(p => p.category).filter(Boolean)))];
  const filtered = products.filter(p => p.name && (cat === "All" || p.category === cat) && p.name.toLowerCase().includes(search.toLowerCase()));
  return <div className="shop-page">
    <div className="hero">
      <div className="hero-icon">🎮</div>
      <h1 className="hero-title">GAME KEY SHOP</h1>
      <p className="hero-sub">รหัสเกมส์พรีเมียม · ส่งทันที · ปลอดภัย 100%</p>
    </div>
    <div className="search-row"><input className="search-input" placeholder="🔍 ค้นหาเกม..." value={search} onChange={e => setSearch(e.target.value)} /></div>
    <div className="cat-bar">{dynamicCats.map(c => <button key={c} className={`cat-btn ${cat === c ? "active" : ""}`} onClick={() => setCat(c)}>{GICONS[c] || "🎮"} {c}</button>)}</div>
    {loading ? <div className="empty-state">⏳ กำลังโหลด...</div>
      : filtered.length === 0 ? <div className="empty-state">
          {products.length === 0 ? (
            <><div style={{ fontSize: 48, marginBottom: 12 }}>🛒</div><div style={{ fontWeight: 700, color: "var(--tx)", marginBottom: 6 }}>ยังไม่มีสินค้า</div><div style={{ fontSize: 12, color: "var(--tx3)" }}>แอดมินกำลังเพิ่มสินค้าเร็ว ๆ นี้</div></>
          ) : "🔍 ไม่พบสินค้า"}
        </div>
        : <div className="product-grid">{filtered.map(p => <div key={p.id} className="product-card">
          <div className="card-img-wrap"><img src={p.image || `https://placehold.co/300x160/0f0f1e/8b5cf6?text=${encodeURIComponent(p.name)}`} alt={p.name} className="card-img" /></div>
          <div className="card-body">
            <span className="cat-badge">{GICONS[p.category] || "🎮"} {p.category}</span>
            <div className="card-name">{p.name}</div>
            <div className="card-desc">{p.description || "รหัสเกมส์พรีเมียม"}</div>
            <div className="card-meta"><span className="card-price">฿{p.price?.toLocaleString()}</span><span className={p.stock > 0 ? "in-stock" : "out-stock"}>{p.stock > 0 ? `✅ ${p.stock}` : "❌ หมด"}</span></div>
            <button className={`buy-btn ${p.stock > 0 ? "active" : "disabled"}`} disabled={p.stock === 0} onClick={() => p.stock > 0 && setBuy(p)}>{p.stock > 0 ? "🛒 ซื้อเลย" : "หมดสต็อก"}</button>
          </div>
        </div>)}</div>}
    {buy && <BuyModal product={buy} user={user} userDoc={userDoc} onClose={() => setBuy(null)} showToast={showToast} onOpenChat={onOpenChat} />}
  </div>;
}

// ─── ROOT APP ─────────────────────────────────────────────────
// ─── ROOT APP ─────────────────────────────────────────────────
export default function App() {
  const [user, setUser] = useState(undefined);
  const [userDoc, setUserDoc] = useState(null);
  const [products, setProducts] = useState([]);
  const [prodLoad, setProdLoad] = useState(true);
  const [page, setPage] = useState("shop");
  const [captcha, setCaptcha] = useState(false);
  const [adminPassed, setAdminPassed] = useState(false);
  const [gameAdminPassed, setGameAdminPassed] = useState(false);
  const [showTopUp, setTopUp] = useState(false);
  const [showContact, setContact] = useState(false);
  const [showOrders, setOrders] = useState(false);
  const [showProfile, setProfile] = useState(false);
  const [activeChat, setActiveChat] = useState(null);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [unreadCount, setUnreadCount] = useState(0);
  const [toast, showToast] = useToast();

  // ─── Notification states ─────────────────────────────────────
  const [notifPopup, setNotifPopup] = useState(null);
  const [adminNotifPopup, setAdminNotifPopup] = useState(null);
  const prevUserUnread = useRef({});
  const prevAdminUnread = useRef({});
  const origTitle = useRef(document.title);

  const safeNotify = useCallback((title, options) => {
    try {
      if (typeof Notification === "undefined") return;
      // Safari requires user gesture for requestPermission, skip auto-request
      if (Notification.permission === "granted") {
        new Notification(title, options);
      } else if (Notification.permission === "default") {
        // Only request on explicit user interaction, not auto
        Notification.requestPermission().then(perm => {
          if (perm === "granted") new Notification(title, options);
        }).catch(() => { });
      }
    } catch (_) { }
  }, []);

  const playBeep = useCallback((freq = 660, freq2 = null) => {
    try {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      const ctx = new AC();
      const g = ctx.createGain();
      g.connect(ctx.destination);
      g.gain.setValueAtTime(0.3, ctx.currentTime);
      g.gain.exponentialRampToValueAtTime(0.01, ctx.currentTime + 0.45);
      const o1 = ctx.createOscillator(); o1.connect(g); o1.frequency.value = freq; o1.start(); o1.stop(ctx.currentTime + 0.45);
      if (freq2) { const o2 = ctx.createOscillator(); o2.connect(g); o2.frequency.value = freq2; o2.start(ctx.currentTime + 0.15); o2.stop(ctx.currentTime + 0.45); }
    } catch (_) { }
  }, []);

  // navbar unread badge
  useEffect(() => {
    if (!user?.uid) return;
    let a = 0, b = 0;
    const u1 = onSnapshot(query(collection(db, "chats"), where("uid", "==", user.uid), where("unreadUser", "==", true)), snap => { a = snap.size; setUnreadCount(a + b); });
    const u2 = onSnapshot(query(collection(db, "topupgame_chats"), where("uid", "==", user.uid), where("unreadUser", "==", true)), snap => { b = snap.size; setUnreadCount(a + b); });
    return () => { u1(); u2(); };
  }, [user?.uid]);

  const isSuperAdmin = user && SUPER_ADMIN_EMAILS.includes(user.email);
  const isGameAdmin = user && (userDoc?.role === "gameadmin" || userDoc?.role === "admin" || isSuperAdmin);

  // ── USER: แจ้งเตือนข้อความใหม่ + สถานะ topup เปลี่ยน ────────
  useEffect(() => {
    if (!user?.uid) return;
    let ready = false;
    const t0 = setTimeout(() => { ready = true; }, 1500);

    const handleChat = (snap, col) => {
      snap.docs.forEach(d => {
        const prev = prevUserUnread.current[d.id];
        const curr = d.data().unreadUser;
        if (ready && curr === true && prev !== true) {
          const data = d.data();
          const adminName = data.lastAdminName || "KEYSHOP Support";
          const title = data.type === "topup" ? `💳 เติมเงิน ฿${data.amount?.toLocaleString()}` : data.productName || adminName;
          // ระดับ admin ส่งผลต่อขนาด/สีของ popup
          const adminRole = data.lastAdminRole || "support"; // "superadmin" | "gameadmin" | "support"
          setNotifPopup({ msg: data.lastMsg || "มีข้อความใหม่", name: adminName, chatId: d.id, chatCol: col, productName: title, adminRole });
          const beepFreq = adminRole === "superadmin" ? 880 : adminRole === "gameadmin" ? 660 : 520;
          playBeep(beepFreq, adminRole === "superadmin" ? 1100 : null);
          safeNotify("💬 ข้อความใหม่ — KEYSHOP", { body: `${adminName}: ${data.lastMsg || "มีข้อความใหม่"}` });
        }
        prevUserUnread.current[d.id] = curr;
      });
    };

    // แจ้งเมื่อสถานะ topup เปลี่ยน
    const prevStatus = {};
    const u3 = onSnapshot(query(collection(db, "topups"), where("uid", "==", user.uid)), snap => {
      snap.docs.forEach(d => {
        const prev = prevStatus[d.id];
        const curr = d.data().status;
        if (ready && prev && prev !== curr) {
          if (curr === "approved") {
            const msg = `✅ เติมเงิน ฿${d.data().amount?.toLocaleString()} อนุมัติแล้ว!`;
            setNotifPopup({ msg, name: "KEYSHOP", chatId: d.data().chatId, chatCol: "chats", productName: "💳 เติมเงินสำเร็จ" });
            playBeep(660);
            safeNotify("💳 เติมเงินสำเร็จ!", { body: msg });
          } else if (curr === "rejected") {
            setNotifPopup({ msg: `❌ สลิปเติมเงิน ฿${d.data().amount?.toLocaleString()} ไม่ผ่าน`, name: "KEYSHOP", chatId: d.data().chatId, chatCol: "chats", productName: "💳 เติมเงิน" });
            playBeep(440);
          }
        }
        prevStatus[d.id] = curr;
      });
    });

    const u1 = onSnapshot(query(collection(db, "chats"), where("uid", "==", user.uid)), s => handleChat(s, "chats"));
    const u2 = onSnapshot(query(collection(db, "topupgame_chats"), where("uid", "==", user.uid)), s => handleChat(s, "topupgame_chats"));

    // แจ้งเมื่อสถานะ topupgame_requests เปลี่ยน (admin อนุมัติ/ปฏิเสธ)
    const prevGameStatus = {};
    const u4 = onSnapshot(query(collection(db, "topupgame_requests"), where("uid", "==", user.uid)), snap => {
      snap.docs.forEach(d => {
        const prev = prevGameStatus[d.id];
        const curr = d.data().status;
        if (ready && prev && prev !== curr) {
          const data = d.data();
          if (curr === "approved") {
            const msg = `✅ อนุมัติเติมเกม "${data.gameName}" แล้ว!\n📦 ${data.packageLabel} · ฿${data.price?.toLocaleString()}`;
            setNotifPopup({ msg, name: "KEYSHOP", chatId: data.chatId, chatCol: "topupgame_chats", productName: `🎮 ${data.gameName}` });
            playBeep(660);
            safeNotify(`🎮 เติมเกมสำเร็จ!`, { body: msg });
          } else if (curr === "rejected") {
            const msg = `❌ คำขอเติมเกม "${data.gameName}" ไม่ผ่านการอนุมัติ`;
            setNotifPopup({ msg, name: "KEYSHOP", chatId: data.chatId, chatCol: "topupgame_chats", productName: `🎮 ${data.gameName}` });
            playBeep(440);
          }
        }
        prevGameStatus[d.id] = curr;
      });
    });

    return () => { u1(); u2(); u3(); u4(); clearTimeout(t0); };
  }, [user?.uid, playBeep]);

  // ── ADMIN: แจ้งเตือนทุก admin เมื่อมีข้อความ/ออร์เดอร์/สลิปใหม่ ──
  useEffect(() => {
    if (!user?.uid || (!isSuperAdmin && !isGameAdmin)) return;
    let titleInterval = null;
    const flashTitle = name => {
      let on = true; clearInterval(titleInterval);
      titleInterval = setInterval(() => { document.title = on ? `🔔 ${name} — KEYSHOP` : origTitle.current; on = !on; }, 900);
      setTimeout(() => { clearInterval(titleInterval); document.title = origTitle.current; }, 12000);
    };

    // รอ 2 วิก่อนเริ่ม track ป้องกัน fire ตอน mount
    let ready = false;
    const t0 = setTimeout(() => { ready = true; }, 2000);

    const fire = (popup, beep1, beep2) => {
      if (!ready) return;
      setAdminNotifPopup(popup);
      playBeep(beep1, beep2);
      flashTitle(popup.name);
      safeNotify(`🔔 KEYSHOP — ${popup.label}`, { body: `${popup.name}: ${popup.msg}` });
    };

    const handleChatSnap = (snap, col, label) => {
      snap.docChanges().forEach(change => {
        const d = change.doc;
        const data = d.data();
        const prev = prevAdminUnread.current[d.id];
        const curr = data.unreadAdmin;
        // Fire on: (1) new doc with unreadAdmin, OR (2) unreadAdmin flipped to true
        const isNew = change.type === "added";
        const becameUnread = change.type === "modified" && curr === true && prev !== true;
        if ((isNew && curr === true || becameUnread) && !data.archived && !data.deleted) {
          const typeLabel = data.type === "topup" ? "💳 สลิปเติมเงิน" : data.type === "order" ? "🛒 ออร์เดอร์" : data.type === "support" ? "💬 ติดต่อ Support" : label;
          fire({ msg: data.lastMsg || "มีข้อความใหม่", name: data.userName || "ลูกค้า", chatId: d.id, chatCol: col, label: typeLabel }, 880, 1100);
        }
        prevAdminUnread.current[d.id] = curr;
      });
    };

    const unsubs = [() => clearTimeout(t0)];

    // [1] ทุกแชทใน chats collection — ทุก admin เห็น
    unsubs.push(onSnapshot(
      query(collection(db, "chats"), orderBy("updatedAt", "desc")),
      s => handleChatSnap(s, "chats", "💬 แชทใหม่")
    ));

    // [2] สลิปใหม่ (added)
    unsubs.push(onSnapshot(
      query(collection(db, "topups"), where("status", "==", "pending")),
      snap => snap.docChanges().forEach(ch => {
        if (ch.type === "added") {
          const d = ch.doc.data();
          fire({ msg: `ส่งสลิป ฿${d.amount?.toLocaleString()} รอตรวจสอบ`, name: d.userName || "ลูกค้า", chatId: d.chatId || null, chatCol: "chats", label: "💳 สลิปใหม่!" }, 880, 1100);
        }
      })
    ));

    // [3] ออร์เดอร์ใหม่
    unsubs.push(onSnapshot(
      query(collection(db, "orders"), orderBy("createdAt", "desc")),
      snap => snap.docChanges().forEach(ch => {
        if (ch.type === "added") {
          const d = ch.doc.data();
          fire({ msg: `ซื้อ ${d.productName} ฿${d.price?.toLocaleString()}`, name: d.buyerName || "ลูกค้า", chatId: `order_${d.ref}`, chatCol: "chats", label: "🛒 ออร์เดอร์ใหม่!" }, 1000, 1300);
        }
      })
    ));

    // [4] topupgame_chats + requests ใหม่
    if (isGameAdmin) {
      unsubs.push(onSnapshot(
        collection(db, "topupgame_chats"),
        s => handleChatSnap(s, "topupgame_chats", "🎮 แชทเกม")
      ));
      unsubs.push(onSnapshot(
        query(collection(db, "topupgame_requests"), where("status", "==", "pending")),
        snap => snap.docChanges().forEach(ch => {
          if (ch.type === "added") {
            const d = ch.doc.data();
            fire({ msg: `${d.gameName} ${d.packageLabel} ฿${d.price?.toLocaleString()}`, name: d.userName || "ลูกค้า", chatId: d.chatId || null, chatCol: "topupgame_chats", label: "🎮 คำขอเติมเกมใหม่!" }, 880, 1100);
          }
        })
      ));
    }

    return () => { unsubs.forEach(u => typeof u === "function" && u()); clearInterval(titleInterval); document.title = origTitle.current; };
  }, [user?.uid, isSuperAdmin, isGameAdmin, playBeep]);

  useEffect(() => {
    return onAuthStateChanged(auth, u => {
      setUser(u || null);
      if (u) {
        // ใช้ setDoc merge แทน updateDoc ป้องกัน "No document to update" error
        setDoc(doc(db, "users", u.uid), { online: true, lastSeen: serverTimestamp() }, { merge: true }).catch(() => { });
        const handler = () => setDoc(doc(db, "users", u.uid), { online: false, lastSeen: serverTimestamp() }, { merge: true }).catch(() => { });
        window.addEventListener("beforeunload", handler);
        const unsub = onSnapshot(
          doc(db, "users", u.uid),
          snap => setUserDoc(snap.exists() ? snap.data() : null),
          err => console.error("userDoc snapshot error:", err.message)
        );
        return () => { unsub(); window.removeEventListener("beforeunload", handler); };
      } else setUserDoc(null);
    });
  }, []);

  useEffect(() => {
    const unsub = onSnapshot(collection(db, "products"), snap => { setProducts(snap.docs.map(d => ({ id: d.id, ...d.data() }))); setProdLoad(false); });
    return unsub;
  }, []);

  useEffect(() => {
    const p = new URLSearchParams(window.location.search);
    if (p.get("admin") === ADMIN_SECRET) setAdminPassed(true);
  }, []);

  if (!captcha) return <><link href="https://fonts.googleapis.com/css2?family=Rajdhani:wght@500;700;800&family=Kanit:wght@400;600;700&display=swap" rel="stylesheet" /><CaptchaGate onPass={() => setCaptcha(true)} /></>;
  if (user === undefined) return <div style={{ minHeight: "100vh", background: "#070711", display: "flex", alignItems: "center", justifyContent: "center", color: "#a855f7", fontSize: 18, fontFamily: "Kanit,sans-serif" }}>⚡ กำลังโหลด...</div>;
  if (!user) return <><link href="https://fonts.googleapis.com/css2?family=Rajdhani:wght@500;700;800&family=Kanit:wght@400;600;700&display=swap" rel="stylesheet" /><AuthGate showToast={showToast} /><Toast t={toast} /></>;
  if (page === "admin" && isSuperAdmin && !adminPassed) return <><link href="https://fonts.googleapis.com/css2?family=Rajdhani:wght@500;700;800&family=Kanit:wght@400;600;700&display=swap" rel="stylesheet" /><AdminSecretGate onPass={() => setAdminPassed(true)} title="Super Admin Access" /></>;
  if (page === "gameadmin" && isGameAdmin && !gameAdminPassed) return <><link href="https://fonts.googleapis.com/css2?family=Rajdhani:wght@500;700;800&family=Kanit:wght@400;600;700&display=swap" rel="stylesheet" /><AdminSecretGate onPass={() => setGameAdminPassed(true)} title="Game Admin Access" /></>;

  return (
    <div className="app">
      <div className="bg-glow" />
      <link href="https://fonts.googleapis.com/css2?family=Rajdhani:wght@500;700;800&family=Kanit:wght@400;600;700&display=swap" rel="stylesheet" />

      <nav className="navbar">
        <button className="nav-logo" onClick={() => { setPage("shop"); setMobileNavOpen(false); }}>⚡ KEYSHOP</button>
        <div className="nav-links desktop-nav">
          <button className={`nav-btn ${page === "shop" ? "active" : ""}`} onClick={() => setPage("shop")}>🏪 ร้านค้า</button>
          <button className={`nav-btn ${page === "topupgame" ? "active" : ""}`} onClick={() => setPage("topupgame")}>🎮 เติมเกม</button>
          <button className="nav-btn" onClick={() => setOrders(true)}>🧾 ประวัติ</button>
          <button className="nav-btn contact-nav-btn" onClick={() => setContact(true)}>💬 ติดต่อแอดมิน</button>
          <button className={`nav-btn ${page === "inbox" ? "active" : ""}`} style={{ position: "relative" }} onClick={() => setPage("inbox")}>
            📬 กล่องข้อความ{unreadCount > 0 && <span className="nav-notif-dot">{unreadCount > 9 ? "9+" : unreadCount}</span>}
          </button>
          <button className="nav-btn topup-btn" onClick={() => setTopUp(true)}>💳 เติมเงิน</button>
          {isSuperAdmin && <button className={`nav-btn admin-btn ${page === "admin" ? "active" : ""}`} onClick={() => setPage("admin")}>⚙️ Admin</button>}
          {isGameAdmin && <button className={`nav-btn gameadmin-btn ${page === "gameadmin" ? "active" : ""}`} onClick={() => setPage("gameadmin")}>🎮 Admin เกม</button>}
          <div className="user-menu">
            <div className="user-balance-chip" onClick={() => setTopUp(true)}>
              <span className="uname">👤 {userDoc?.displayName || user.email.split("@")[0]}</span>
              <span className="bal">฿{Number(userDoc?.balance || 0).toLocaleString()}</span>
            </div>
            <button className="user-avatar-btn" onClick={() => setProfile(true)}>{userDoc?.avatarUrl ? <img src={userDoc.avatarUrl} alt="av" /> : <span>😊</span>}</button>
            <button className="nav-btn logout-btn" onClick={() => { signOut(auth); setPage("shop"); showToast("👋 ออกจากระบบแล้ว"); }}>ออก</button>
          </div>
        </div>
        <div className="mobile-nav-right">
          <div className="user-balance-chip-sm" onClick={() => setTopUp(true)}>฿{Number(userDoc?.balance || 0).toLocaleString()}</div>
          <button className="user-avatar-btn" onClick={() => setProfile(true)}>{userDoc?.avatarUrl ? <img src={userDoc.avatarUrl} alt="av" /> : <span>😊</span>}</button>
          <button className="mobile-nav-toggle" onClick={() => setMobileNavOpen(o => !o)}>☰</button>
        </div>
      </nav>

      {mobileNavOpen && (
        <div className="mobile-nav-menu">
          <button className="mobile-nav-item" onClick={() => { setPage("shop"); setMobileNavOpen(false); }}>🏪 ร้านค้า</button>
          <button className="mobile-nav-item" onClick={() => { setPage("topupgame"); setMobileNavOpen(false); }}>🎮 เติมเกม</button>
          <button className="mobile-nav-item" onClick={() => { setOrders(true); setMobileNavOpen(false); }}>🧾 ประวัติการซื้อ</button>
          <button className="mobile-nav-item" onClick={() => { setContact(true); setMobileNavOpen(false); }}>💬 ติดต่อแอดมิน</button>
          <button className="mobile-nav-item" style={{ position: "relative" }} onClick={() => { setPage("inbox"); setMobileNavOpen(false); }}>
            📬 กล่องข้อความ{unreadCount > 0 && <span style={{ marginLeft: 6, background: "#ef4444", color: "#fff", borderRadius: 10, padding: "1px 6px", fontSize: 10, fontWeight: 700 }}>{unreadCount}</span>}
          </button>
          <button className="mobile-nav-item topup" onClick={() => { setTopUp(true); setMobileNavOpen(false); }}>💳 เติมเงิน</button>
          {isSuperAdmin && <button className="mobile-nav-item admin" onClick={() => { setPage("admin"); setMobileNavOpen(false); }}>⚙️ Super Admin</button>}
          {isGameAdmin && <button className="mobile-nav-item gameadmin" onClick={() => { setPage("gameadmin"); setMobileNavOpen(false); }}>🎮 Admin เกม</button>}
          <button className="mobile-nav-item logout" onClick={() => { signOut(auth); setPage("shop"); setMobileNavOpen(false); showToast("👋 ออกจากระบบแล้ว"); }}>🚪 ออกจากระบบ</button>
        </div>
      )}

      {page === "shop" && <ShopPage products={products} loading={prodLoad} user={user} userDoc={userDoc} showToast={showToast} openTopUp={() => setTopUp(true)} onOpenChat={setActiveChat} openContact={() => setContact(true)} openOrders={() => setOrders(true)} />}
      {page === "topupgame" && <TopupGamePage user={user} userDoc={userDoc} showToast={showToast} onBack={() => setPage("shop")} />}
      {page === "admin" && isSuperAdmin && adminPassed && <AdminPage products={products} user={user} userDoc={userDoc} onBack={() => setPage("shop")} />}
      {page === "gameadmin" && isGameAdmin && gameAdminPassed && <GameAdminPage user={user} userDoc={userDoc} onBack={() => setPage("shop")} />}
      {page === "inbox" && <InboxPage user={user} userDoc={userDoc} onBack={() => setPage("shop")} onOpenChat={c => setActiveChat(c)} openContact={() => setContact(true)} />}

      {showTopUp && <TopUpModal user={user} userDoc={userDoc} onClose={() => setTopUp(false)} showToast={showToast} />}
      {showContact && <ContactAdminModal user={user} userDoc={userDoc}
        onClose={() => setContact(false)}
        onAdminSelected={(chatId, name) => {
          setContact(false);
          setActiveChat({ chatId, chatCol: "chats", productName: name, orderRef: "", gameKey: "" });
        }} />}
      {showOrders && <MyOrdersModal user={user} onClose={() => setOrders(false)} onOpenChat={setActiveChat} />}
      {showProfile && <ProfileModal user={user} userDoc={userDoc} onClose={() => setProfile(false)} showToast={showToast} />}
      {activeChat && <UniversalChatModal user={user} userDoc={userDoc} chatId={activeChat.chatId} chatCol={activeChat.chatCol || "chats"} productName={activeChat.productName} orderRef={activeChat.orderRef} gameKey={activeChat.gameKey} onClose={() => setActiveChat(null)} />}

      {/* ── USER popup — รองรับมือถือ (touch + safe-area) ── */}
      {notifPopup && (() => {
        const role = notifPopup.adminRole || "support";
        const cfg = {
          superadmin: { bg: "linear-gradient(135deg,#1c0a00,#3d1800)", border: "#f59e0b", shadow: "rgba(245,158,11,0.55)", labelColor: "#f59e0b", icon: "👑" },
          gameadmin: { bg: "linear-gradient(135deg,#001a10,#003020)", border: "#10b981", shadow: "rgba(16,185,129,0.45)", labelColor: "#10b981", icon: "🎮" },
          support: { bg: "linear-gradient(135deg,#1e1040,#2d1b69)", border: "#7c3aed", shadow: "rgba(124,58,237,0.45)", labelColor: "#a855f7", icon: "💬" },
        }[role] || { bg: "linear-gradient(135deg,#1e1040,#2d1b69)", border: "#7c3aed", shadow: "rgba(124,58,237,0.45)", labelColor: "#a855f7", icon: "💬" };

        const handleOpen = () => {
          if (notifPopup.chatId) {
            if (page === "admin" || page === "gameadmin") setPage("shop");
            setTimeout(() => setActiveChat({ chatId: notifPopup.chatId, chatCol: notifPopup.chatCol || "chats", productName: notifPopup.productName || "แชท", orderRef: "", gameKey: "" }), page === "admin" || page === "gameadmin" ? 100 : 0);
          } else { setPage("inbox"); }
          setNotifPopup(null);
        };

        return (
          <div style={{
            position: "fixed",
            /* มือถือ: ชิดด้านล่าง เผื่อ safe-area / desktop: bottom-right */
            bottom: "calc(16px + env(safe-area-inset-bottom, 0px))",
            right: 12, left: 12,
            /* desktop override */
            maxWidth: 380,
            marginLeft: "auto",
            background: cfg.bg,
            border: `1.5px solid ${cfg.border}`,
            borderRadius: 18,
            padding: "14px 16px",
            zIndex: 99999,
            boxShadow: `0 8px 32px ${cfg.shadow}`,
            animation: "slideInRight 0.3s ease",
            pointerEvents: "all",
            touchAction: "manipulation",
          }}>
            {/* Header row */}
            <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 6 }}>
              <span style={{ fontSize: 22 }}>{cfg.icon}</span>
              <div style={{ fontSize: 13, color: cfg.labelColor, fontWeight: 800, flex: 1, lineHeight: 1.2 }}>
                {notifPopup.productName || "ข้อความใหม่"}
              </div>
              {/* ปุ่มปิด — ใหญ่พอสำหรับนิ้วมือ (44×44px) */}
              <button
                onTouchEnd={e => { e.stopPropagation(); e.preventDefault(); setNotifPopup(null); }}
                onClick={e => { e.stopPropagation(); setNotifPopup(null); }}
                style={{ background: "rgba(255,255,255,0.15)", border: "none", color: "#fff", fontSize: 16, fontWeight: 900, borderRadius: 8, minWidth: 44, minHeight: 44, width: 44, height: 44, cursor: "pointer", display: "flex", alignItems: "center", justifyContent: "center", flexShrink: 0, padding: 0, touchAction: "manipulation" }}>
                ✕
              </button>
            </div>
            <div style={{ fontSize: 12, color: "#c4b5fd", marginBottom: 4 }}>👤 {notifPopup.name || "KEYSHOP"}</div>
            <div style={{ fontSize: 13, color: "#e2e8f0", lineHeight: 1.5, marginBottom: 12 }}>
              {notifPopup.msg?.slice(0, 100)}{(notifPopup.msg?.length || 0) > 100 ? "..." : ""}
            </div>
            {/* ปุ่มเปิดแชท — เต็มความกว้าง แตะง่าย */}
            <button
              onTouchEnd={e => { e.preventDefault(); handleOpen(); }}
              onClick={handleOpen}
              style={{ width: "100%", padding: "12px", borderRadius: 12, background: cfg.bg, border: `1.5px solid ${cfg.border}`, color: "#fff", fontSize: 14, fontWeight: 700, cursor: "pointer", fontFamily: "Kanit,sans-serif", touchAction: "manipulation", display: "flex", alignItems: "center", justifyContent: "center", gap: 6 }}>
              💬 แตะเพื่อเปิดแชท
            </button>
          </div>
        );
      })()}

      {/* ── ADMIN popup — รองรับมือถือ ── */}
      {adminNotifPopup && (isSuperAdmin || isGameAdmin) && (() => {
        const handleAdminOpen = () => {
          if (adminNotifPopup.chatId) {
            if (page === "admin" || page === "gameadmin") setPage("shop");
            setTimeout(() => setActiveChat({ chatId: adminNotifPopup.chatId, chatCol: adminNotifPopup.chatCol || "chats", productName: adminNotifPopup.label || "แชท", orderRef: "", gameKey: "" }), page === "admin" || page === "gameadmin" ? 100 : 0);
          } else { setPage(adminNotifPopup.chatCol === "topupgame_chats" ? "gameadmin" : "shop"); }
          setAdminNotifPopup(null);
        };
        const popupBottom = notifPopup
          ? "calc(230px + env(safe-area-inset-bottom, 0px))"
          : "calc(16px + env(safe-area-inset-bottom, 0px))";
        return (
          <div style={{
            position: "fixed",
            bottom: popupBottom,
            right: 12, left: 12,
            maxWidth: 380,
            marginLeft: "auto",
            background: "linear-gradient(135deg,#1c0a00,#3d1800)",
            border: "1.5px solid #f59e0b",
            borderRadius: 18,
            padding: "14px 16px",
            zIndex: 99999,
            boxShadow: "0 8px 32px rgba(245,158,11,0.5)",
            animation: "slideInRight 0.3s ease",
            pointerEvents: "all",
            touchAction: "manipulation",
          }}>
            <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 6 }}>
              <span style={{ fontSize: 22 }}>🔔</span>
              <div style={{ fontSize: 13, color: "#f59e0b", fontWeight: 800, flex: 1, lineHeight: 1.2 }}>{adminNotifPopup.label}</div>
              <button
                onTouchEnd={e => { e.stopPropagation(); e.preventDefault(); setAdminNotifPopup(null); }}
                onClick={e => { e.stopPropagation(); setAdminNotifPopup(null); }}
                style={{ background: "rgba(255,255,255,0.15)", border: "none", color: "#fff", fontSize: 16, fontWeight: 900, borderRadius: 8, minWidth: 44, minHeight: 44, width: 44, height: 44, cursor: "pointer", display: "flex", alignItems: "center", justifyContent: "center", flexShrink: 0, padding: 0, touchAction: "manipulation" }}>
                ✕
              </button>
            </div>
            <div style={{ fontSize: 14, color: "#fef3c7", fontWeight: 700, marginBottom: 3 }}>{adminNotifPopup.name}</div>
            <div style={{ fontSize: 12, color: "#fde68a", lineHeight: 1.4, marginBottom: 12 }}>
              {adminNotifPopup.msg?.slice(0, 80)}{(adminNotifPopup.msg?.length || 0) > 80 ? "..." : ""}
            </div>
            <button
              onTouchEnd={e => { e.preventDefault(); handleAdminOpen(); }}
              onClick={handleAdminOpen}
              style={{ width: "100%", padding: "12px", borderRadius: 12, background: "rgba(245,158,11,0.35)", border: "1.5px solid #f59e0b", color: "#fff", fontSize: 14, fontWeight: 700, cursor: "pointer", fontFamily: "Kanit,sans-serif", touchAction: "manipulation", display: "flex", alignItems: "center", justifyContent: "center", gap: 6 }}>
              💬 แตะเพื่อเปิดแชท
            </button>
          </div>
        );
      })()}

      <Toast t={toast} />
    </div>
  );
}
