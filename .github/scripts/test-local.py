"""Run Blood tests with a private IPv4 DNS fixture, including on non-systemd hosts."""
import os
import socket
import subprocess
import sys
import threading


def serve(sock):
    while True:
        query, addr = sock.recvfrom(512)
        if len(query) < 17:
            continue
        question = query[12:]
        if question == b"\x09localhost\x00\x00\x01\x00\x01":
            # One A record pointing at the question, TTL 60.
            flags_counts = bytes.fromhex("8180 0001 0001 0000 0000")
            answer = bytes.fromhex("c00c 0001 0001 0000003c 0004 7f000001")
        elif question == b"\x0edoes-not-exist\x07invalid\x00\x00\x01\x00\x01":
            flags_counts = bytes.fromhex("8183 0001 0000 0000 0000")
            answer = b""
        else:
            continue
        sock.sendto(query[:2] + flags_counts + question + answer, addr)


if __name__ == "__main__":
    with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as fixture:
        fixture.bind(("127.0.0.1", 0))
        threading.Thread(target=serve, args=(fixture,), daemon=True).start()
        os.environ["BUPTIME_TEST_DNS"] = "127.0.0.1:%d" % fixture.getsockname()[1]
        raise SystemExit(subprocess.call(["blood", "test", "--frozen", *sys.argv[1:]]))
