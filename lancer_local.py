"""Serve the packaged dashboard on the loopback interface only."""
import asyncio
import errno
import socket
import subprocess
import sys

import uvicorn


async def main():
    with socket.socket() as listener:
        listener.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
        try:
            listener.bind(("127.0.0.1", 8000))
        except OSError as exc:
            if exc.errno != errno.EADDRINUSE:
                raise
            listener.bind(("127.0.0.1", 0))

        port = listener.getsockname()[1]
        url = f"http://127.0.0.1:{port}/"
        config = uvicorn.Config("backend.main:app", host="127.0.0.1", port=port)
        server = uvicorn.Server(config)
        task = asyncio.create_task(server.serve(sockets=[listener]))
        while not server.started and not task.done():
            await asyncio.sleep(0.1)
        if server.started:
            print(f"\nOuvre {url} dans ton navigateur. Pour arrêter, appuie sur Ctrl + C.\n", flush=True)
            if sys.platform == "darwin":
                try:
                    subprocess.Popen(["/usr/bin/open", url])
                except OSError:
                    print("Ouverture automatique indisponible. Utilise le lien ci-dessus.")
        await task
        if not server.started:
            raise SystemExit(1)


if __name__ == "__main__":
    try:
        asyncio.run(main())
    except KeyboardInterrupt:
        pass
