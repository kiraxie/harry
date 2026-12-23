import { createServer } from "node:http";

createServer((_req, res) => res.end("shop\n")).listen(8080);
