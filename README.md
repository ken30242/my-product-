# ⚡ KEYSHOP — เว็บขายรหัสเกมส์

เว็บขายรหัสเกมส์เชื่อมกับ Firebase Firestore โดยตรง

## โครงสร้างไฟล์
```
gamekeyshop/
├── src/
│   ├── App.js          ← โค้ดหลักทั้งหมด (Shop + Admin)
│   ├── App.css         ← สไตล์ Dark Gaming
│   ├── index.js        ← Entry point
│   └── firebase.js     ← Firebase config
├── public/
│   └── index.html
├── firebase.json       ← Firebase Hosting config
├── .firebaserc         ← Project ID
└── package.json
```

## วิธี Deploy

### 1. ติดตั้ง dependencies
```bash
npm install
```

### 2. ติดตั้ง Firebase CLI (ครั้งแรกครั้งเดียว)
```bash
npm install -g firebase-tools
```

### 3. Login Firebase
```bash
firebase login
```

### 4. Build + Deploy ในคำสั่งเดียว
```bash
npm run deploy
```

เว็บจะขึ้นที่: **https://kawin-b4dc5.web.app**

---

## ทดสอบบนเครื่องก่อน Deploy
```bash
npm start
```
เปิด http://localhost:3000

---

## Admin Panel
- กดปุ่ม **⚙️ Admin** มุมขวาบน
- รหัสผ่าน: `admin1234`
- เปลี่ยนรหัสได้ที่บรรทัด `const ADMIN_PASS` ใน `src/App.js`

---

## Firestore Collections
| Collection | ข้อมูล |
|---|---|
| `products` | สินค้าทั้งหมด |
| `orders` | คำสั่งซื้อ + รหัสเกม |

## Firestore Rules (ตั้งใน Firebase Console)
```
rules_version = '2';
service cloud.firestore {
  match /databases/{database}/documents {
    match /products/{doc} {
      allow read: if true;
      allow write: if true; // เปลี่ยนเป็น auth ในงานจริง
    }
    match /orders/{doc} {
      allow read, write: if true;
    }
  }
}
```
