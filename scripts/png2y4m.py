import sys
from PIL import Image
import numpy as np
src, dst = sys.argv[1], sys.argv[2]
W, H = 640, 480
qr = Image.open(src).convert("RGB")
side = 460
qr = qr.resize((side, side), Image.NEAREST)
bg = Image.new("RGB", (W, H), (255, 255, 255)); bg.paste(qr, ((W - side) // 2, (H - side) // 2))
ycc = np.array(bg.convert("YCbCr"))
Y = ycc[:, :, 0].astype(np.uint8)
U = ycc[:, :, 1].reshape(H // 2, 2, W // 2, 2).mean(axis=(1, 3)).astype(np.uint8)
V = ycc[:, :, 2].reshape(H // 2, 2, W // 2, 2).mean(axis=(1, 3)).astype(np.uint8)
with open(dst, "wb") as f:
    f.write(f"YUV4MPEG2 W{W} H{H} F30:1 Ip A1:1 C420jpeg\n".encode())
    for _ in range(60):
        f.write(b"FRAME\n"); f.write(Y.tobytes()); f.write(U.tobytes()); f.write(V.tobytes())
