import http from "node:http";
import { requestHandler } from "./app.js";
import { HOST, PORT } from "./config/env.js";

const server = http.createServer(requestHandler);

server.listen(PORT, HOST, () => {
  console.log(`MenuBurger server listening on http://${HOST}:${PORT}`);
});
