#!/usr/bin/env python3
"""R7.3: fake camera stream for the auto-capture test (SYNTHETIC passport photo only).
Frames: 6 dark, 6 shaking, then 24 steady sharp frames of one generated photo, written as Y4M for
Chrome's --use-file-for-fake-video-capture. Prints the passport number of the photo used.
usage: make_camera_stream.py PHOTOS_DIR OUT.y4m   (PHOTOS_DIR from generate_photos.py)"""
import json, os, subprocess, sys, tempfile
import cv2, numpy as np

src, out = sys.argv[1], sys.argv[2]
items = json.load(open(os.path.join(src, 'photos.json')))
pick = next(x for x in items if '-clean' in x['file'])
im = cv2.imread(os.path.join(src, pick['file']))
W, H = 1920, 1440
base = cv2.resize(im, (W, H), interpolation=cv2.INTER_AREA)
frames = [cv2.convertScaleAbs(base, alpha=0.12, beta=0) for _ in range(6)]
for i in range(6):
    M = np.float32([[1, 0, (i % 2) * 60 - 30], [0, 1, (i % 3) * 40 - 40]])
    frames.append(cv2.warpAffine(base, M, (W, H), borderValue=(90, 90, 90)))
frames += [base] * 24
with tempfile.TemporaryDirectory() as d:
    avi = os.path.join(d, 'f.avi')
    vw = cv2.VideoWriter(avi, cv2.VideoWriter_fourcc(*'MJPG'), 6, (W, H))
    for f in frames: vw.write(f)
    vw.release()
    subprocess.run(['ffmpeg', '-loglevel', 'error', '-y', '-i', avi, '-pix_fmt', 'yuv420p', '-f', 'yuv4mpegpipe', out], check=True)
print(pick['fields']['documentNumber'])
