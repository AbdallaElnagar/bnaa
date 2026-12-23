import React, { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { invoke } from "@tauri-apps/api/core";
import "./styles.css";

type Phase0Status = {
  app: string;
  version: string;
  sqlcipher_available: boolean;
  cipher_version: string | null;
};

function App() {
  const [status, setStatus] = useState<Phase0Status | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    invoke<Phase0Status>("phase0_status")
      .then(setStatus)
      .catch((e) => setError(String(e)));
  }, []);

  return (
    <main>
      <h1>بنّاء</h1>
      <p>تطبيق سطح المكتب — المرحلة 0 (إثبات الأساس فقط)</p>
      {error && <p className="error">تعذر الاتصال بنواة التطبيق: {error}</p>}
      {!status && !error && <p>جارٍ التحقق من قاعدة البيانات المشفرة…</p>}
      {status && (
        <ul>
          <li>الإصدار: {status.version}</li>
          <li>
            SQLCipher:{" "}
            {status.sqlcipher_available
              ? `متاح (${status.cipher_version ?? "?"})`
              : "غير متاح"}
          </li>
        </ul>
      )}
      <p className="note">
        لا توجد بيانات شركة على هذا الجهاز بعد. تسجيل الدخول والمزامنة الفعلية
        في المرحلة 1 بعد اجتياز بوابة المرحلة 0.
      </p>
    </main>
  );
}

createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
