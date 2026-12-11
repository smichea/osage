# SPDX-FileCopyrightText: The osage contributors
# SPDX-License-Identifier: MIT OR Apache-2.0
"""Projection for the quai experiment. X east, Y up, Z south. Heading clockwise from north."""

import math

import numpy as np

ORIGIN = (2.28755943222, 48.8557191467)


def flat_earth(lon, lat, height):
    radians = math.pi / 180
    phi = ORIGIN[1] * radians
    eccentricity2 = 6.6943799901413165e-3
    n = math.sqrt(1 - eccentricity2 * math.sin(phi) ** 2)
    east = 6378137 / n * math.cos(phi) * radians
    north = 6378137 * (1 - eccentricity2) / n**3 * radians
    return np.array([(lon - ORIGIN[0]) * east, height, -(lat - ORIGIN[1]) * north])


def basis(heading_deg, pitch_deg=0, roll_deg=0):
    """Columns are right, up, forward. Positive roll moves the image right axis down."""
    yaw, pitch, roll = np.deg2rad([heading_deg, pitch_deg, roll_deg])
    forward = np.array([np.sin(yaw)*np.cos(pitch), np.sin(pitch), -np.cos(yaw)*np.cos(pitch)])
    level_right = np.array([np.cos(yaw), 0, np.sin(yaw)])
    level_up = np.cross(level_right, forward)
    right = level_right*np.cos(roll) - level_up*np.sin(roll)
    up = level_up*np.cos(roll) + level_right*np.sin(roll)
    return np.column_stack((right, up, forward))


def pose_basis(pose):
    return basis(pose["heading_deg"], pose["pitch_deg"], pose["roll_deg"])


def pano_rays(pixels, pose, shape):
    h, w = shape[:2]
    theta = ((pixels[...,0] + .5) / w - .5) * (2 * np.pi)
    elev = (.5 - (pixels[...,1] + .5) / h) * np.pi
    local = np.stack([np.sin(theta)*np.cos(elev), np.sin(elev), np.cos(theta)*np.cos(elev)], axis=-1)
    return local @ pose_basis(pose).T


def pano_uv(points, pose, shape):
    """Return x and y pixel arrays; shape is (height,width) or image.shape."""
    local = (np.asarray(points) - np.asarray(pose["eye"])) @ pose_basis(pose)
    h, w = shape[:2]
    x = ((.5 + np.arctan2(local[...,0], local[...,2]) / (2*np.pi)) % 1)*w - .5
    y = (.5 - np.arctan2(local[...,1], np.hypot(local[...,0], local[...,2])) / np.pi)*h - .5
    return x, y


def perspective_rays(view):
    eye = np.array(view['eye'])
    forward = np.array(view['target']) - eye
    forward /= np.linalg.norm(forward)
    right = np.cross(forward, view['up'])
    right /= np.linalg.norm(right)
    up = np.cross(right, forward)
    w, h = view['width'], view['height']
    f = (.5*h) / np.tan(np.deg2rad(.5*view['vfov_deg']))
    y, x = np.mgrid[:h, :w]
    return forward + (x[...,None] + .5 - w/2)/f*right - (y[...,None] + .5 - h/2)/f*up


def perspective_photo(src, pose, view):
    import cv2
    eye = np.array(pose['eye'])
    x, y = pano_uv(eye + perspective_rays(view),pose,src.shape)
    return cv2.remap(src, x.astype('float32'), y.astype('float32'), cv2.INTER_CUBIC,
                     borderMode=cv2.BORDER_WRAP)
