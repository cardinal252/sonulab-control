declare const wifiPassword: string, name: string;
// ruleid: stompstation-ts-log-secret
console.log("x", wifiPassword);
// ok: stompstation-ts-log-secret
console.log("x", name);
// ruleid: stompstation-ts-secret-in-web-storage
localStorage.setItem("wifi_password", wifiPassword);
// ok: stompstation-ts-secret-in-web-storage
localStorage.setItem("theme", name);
