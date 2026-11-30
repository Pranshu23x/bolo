// Demo Seva Portal: a fictional multi-step form for testing the Bolo voice agent.
// It behaves like a real portal on purpose: validation, a captcha, an OTP, and one
// silent bug (the PIN code's last two digits get swapped the first time) so the
// agent's read-back check has something real to catch.
(() => {
  const $ = (id) => document.getElementById(id);
  const form = $("app");
  const ALPHA = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  let captcha = "";
  let otp = "";
  let pinTrapArmed = true;

  function drawCaptcha() {
    captcha = Array.from({ length: 5 }, () => ALPHA[Math.floor(Math.random() * ALPHA.length)]).join("");
    const c = $("captchaImg").getContext("2d");
    c.clearRect(0, 0, 160, 48);
    c.font = "bold 28px monospace";
    [...captcha].forEach((ch, i) => {
      c.save();
      c.translate(18 + i * 28, 34);
      c.rotate((Math.random() - 0.5) * 0.5);
      c.fillStyle = ["#1d2433", "#0b4f8a", "#7a2e0e"][i % 3];
      c.fillText(ch, 0, 0);
      c.restore();
    });
    for (let i = 0; i < 4; i++) {
      c.strokeStyle = "rgba(0,0,0,.25)";
      c.beginPath();
      c.moveTo(Math.random() * 160, Math.random() * 48);
      c.lineTo(Math.random() * 160, Math.random() * 48);
      c.stroke();
    }
    window.__demoCaptcha = captcha; // for the automated test only; page JS is not visible to the agent
  }

  function show(step) {
    step = Number(step); // data-next/data-back give strings
    form.querySelectorAll("section[data-step]").forEach((s) => (s.hidden = s.dataset.step !== String(step)));
    form.querySelectorAll(".steps span").forEach((s) =>
      s.dataset.step === String(step) ? s.setAttribute("aria-current", "step") : s.removeAttribute("aria-current")
    );
    if (step === 3 && !captcha) drawCaptcha();
    if (step === 4) renderReview();
    window.scrollTo(0, 0);
  }

  const v = (id) => $(id).value.trim();
  const digits = (s) => s.replace(/\D/g, "");

  function validate(step) {
    const e = [];
    if (step === 1) {
      if (v("name").length < 3) e.push("Enter the full name / पूरा नाम लिखें");
      if (!/^\d{2}\/\d{2}\/\d{4}$/.test(v("dob"))) e.push("Date of birth must be DD/MM/YYYY / जन्म तिथि DD/MM/YYYY में लिखें");
      else {
        const [d, m, y] = v("dob").split("/").map(Number);
        const age = (Date.now() - new Date(y, m - 1, d)) / 3.15576e10;
        if (!(d >= 1 && d <= 31 && m >= 1 && m <= 12) || age < 60) e.push("Applicant must be 60 or older / आवेदक की आयु 60 वर्ष या अधिक होनी चाहिए");
      }
      if (!/^[6-9]\d{9}$/.test(digits(v("mobile")))) e.push("Mobile number must be 10 digits / मोबाइल नंबर 10 अंकों का हो");
      if (!form.querySelector("input[name=gender]:checked")) e.push("Select gender / लिंग चुनें");
      if (digits(v("aadhaar")).length !== 12) e.push("Aadhaar must be 12 digits / आधार 12 अंकों का हो");
    }
    if (step === 2) {
      if (v("address").length < 4) e.push("Enter the address / पता लिखें");
      if (!v("district")) e.push("Select the district / ज़िला चुनें");
      if (!/^\d{6}$/.test(v("pincode"))) e.push("PIN code must be 6 digits / पिन कोड 6 अंकों का हो");
      if (!/^\d{9,18}$/.test(digits(v("bank")))) e.push("Bank account number must be 9 to 18 digits / बैंक खाता संख्या 9 से 18 अंकों की हो");
      if (!/^[A-Z]{4}0[A-Z0-9]{6}$/i.test(v("ifsc"))) e.push("IFSC must look like SBIN0001234 / IFSC SBIN0001234 जैसा हो");
    }
    if (step === 3) {
      if (v("captcha").replace(/\s/g, "").toUpperCase() !== captcha) {
        e.push("Captcha does not match. A new one is shown. / कैप्चा गलत है, नया कैप्चा दिखाया गया है");
        $("captcha").value = "";
        drawCaptcha();
      }
      if (!otp) e.push("Press Send OTP first / पहले ओटीपी भेजें दबाएँ");
      else if (digits(v("otp")) !== otp) e.push("OTP is wrong / ओटीपी गलत है");
    }
    $("err" + step).textContent = e.join(". ");
    return e.length === 0;
  }

  const LABELS = {
    name: "Full name", dob: "Date of birth", mobile: "Mobile", gender: "Gender", aadhaar: "Aadhaar",
    address: "Address", district: "District", pincode: "PIN code", bank: "Bank account", ifsc: "IFSC",
  };

  function values() {
    const out = {};
    for (const k of Object.keys(LABELS)) {
      out[k] = k === "gender" ? form.querySelector("input[name=gender]:checked")?.value || "" : v(k);
    }
    return out;
  }

  function renderReview() {
    const dl = $("review");
    dl.innerHTML = "";
    for (const [k, val] of Object.entries(values())) {
      const dt = document.createElement("dt");
      dt.textContent = LABELS[k];
      const dd = document.createElement("dd");
      dd.textContent = val;
      dl.append(dt, dd);
    }
  }

  form.addEventListener("click", (e) => {
    const next = e.target.closest("[data-next]");
    const back = e.target.closest("[data-back]");
    if (next) {
      const cur = Number(next.dataset.next) - 1;
      if (validate(cur)) show(next.dataset.next);
    }
    if (back) show(back.dataset.back);
  });

  // The deliberate bug: the first PIN code entered silently gets its last two digits swapped
  // (751001 -> 751010). It still passes validation, so only a read-back of the page catches it.
  $("pincode").addEventListener("change", () => {
    const p = $("pincode").value;
    if (pinTrapArmed && /^\d{6}$/.test(p) && p[4] !== p[5]) {
      pinTrapArmed = false;
      $("pincode").value = p.slice(0, 4) + p[5] + p[4];
    }
  });

  $("newCaptcha").addEventListener("click", drawCaptcha);

  $("sendOtp").addEventListener("click", () => {
    otp = String(Math.floor(100000 + Math.random() * 900000)); // 6 digits, like real Indian OTPs
    window.__demoOtp = otp;
    const sms = $("sms");
    const m = digits(v("mobile"));
    sms.innerHTML = "";
    const b = document.createElement("b");
    b.textContent = `Demo SMS to ${m ? "xxxxxx" + m.slice(-4) : "your phone"}`;
    sms.append(b, `Your Demo Seva OTP is ${otp}. Do not share it with anyone.`);
    sms.hidden = false;
    $("sendOtp").textContent = "OTP sent / ओटीपी भेजा गया";
  });

  form.addEventListener("submit", (e) => {
    e.preventDefault();
    if (!$("declare").checked) {
      $("err4").textContent = "Tick the declaration first / पहले घोषणा पर टिक करें";
      return;
    }
    const no = "SEVA-2026-" + String(Math.floor(10000 + Math.random() * 90000));
    const record = { no, ...values(), status: "Received / प्राप्त", submittedAt: new Date().toISOString() };
    const all = JSON.parse(localStorage.getItem("seva_apps") || "{}");
    all[no] = record;
    localStorage.setItem("seva_apps", JSON.stringify(all));
    window.__lastApplication = record;
    form.hidden = true;
    $("sms").hidden = true;
    $("appNo").textContent = no;
    $("receipt").hidden = false;
  });

  show(1);
})();
