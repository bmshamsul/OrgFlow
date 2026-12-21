/* global http, json, API, EMAIL, PASSWORD, TEXT */
// Plays the colleague: signs in over the API and writes TEXT in the colleague's first
// conversation, so a flow can check that an open thread receives it without being reloaded.
// Env (all from the flow): API (host URL of the throwaway API), EMAIL, PASSWORD, TEXT.
var base = API + "/api/v1";
var headers = { "Content-Type": "application/json" };
var login = http.post(base + "/auth/token", {
  headers: headers,
  body: JSON.stringify({ email: EMAIL, password: PASSWORD, device_label: "e2e colleague" }),
});
var token = json(login.body).access_token;
if (!token) throw new Error("colleague sign-in failed: " + login.body);
var auth = { "Content-Type": "application/json", Authorization: "Bearer " + token };
var list = json(http.get(base + "/messaging/conversations", { headers: auth }).body);
if (!list.results || list.results.length === 0) throw new Error("no conversation to write in");
var sent = http.post(base + "/messaging/conversations/" + list.results[0].id + "/messages", {
  headers: auth,
  body: JSON.stringify({ body: TEXT }),
});
if (sent.status !== 201) throw new Error("send failed: " + sent.status + " " + sent.body);
