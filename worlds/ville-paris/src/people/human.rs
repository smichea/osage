// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

use osage_dynamics::Part;

// Bind landmarks in metres, rounded from the CC0 Quaternius male skeleton in the asset manifest.
// Radius, kilograms and angular limits in degrees are model parameters for this experiment.
pub fn human() -> Vec<Part> {
    let fixed = [0., 0.];
    let base = [0., 0.949, -0.043];
    let spine = [0., 1.072, -0.007];
    let neck = [0., 1.520, -0.041];
    let mut parts = vec![
        Part::between("pelvis", None, [[0., 0.84, -0.043], spine], 0.13, 11., [fixed; 3]),
        Part::between("spine_01", Some(0), [spine, neck], 0.15, 25., [[-30., 30.], [-25., 25.], [-25., 25.]]),
        Part::between("Head", Some(1), [neck, [0., 1.79, -0.017]], 0.10, 5., [[-40., 40.], [-55., 55.], [-30., 30.]]),
    ];
    for (s, names) in [
        (1., ["upperarm_l", "lowerarm_l", "hand_l", "thigh_l", "calf_l", "foot_l"]),
        (-1., ["upperarm_r", "lowerarm_r", "hand_r", "thigh_r", "calf_r", "foot_r"]),
    ] {
        let shoulder = [s * 0.212, 1.455, -0.065];
        let elbow = [s * 0.463, 1.455, -0.073];
        let wrist = [s * 0.706, 1.455, -0.065];
        let arm = parts.len();
        parts.push(Part::between(
            names[0],
            Some(1),
            [shoulder, elbow],
            0.061,
            3.,
            [[-80., 80.], [-85., 85.], [-90., 90.]],
        ));
        let elbow_flex = if s > 0. { [-130., 2.] } else { [-2., 130.] };
        parts.push(Part::between(names[1], Some(arm), [elbow, wrist], 0.052, 1.55, [fixed, elbow_flex, fixed]));
        parts.push(Part::between(
            names[2],
            Some(arm + 1),
            [wrist, [s * 0.83, 1.455, -0.06]],
            0.041,
            0.45,
            [[-35., 35.], [-35., 35.], [-35., 35.]],
        ));
        let hip = [s * 0.114, base[1] + 0.022, -0.036];
        let knee = [s * 0.114, 0.542, -0.036];
        let ankle = [s * 0.114, 0.086, -0.088];
        let leg = parts.len();
        parts.push(Part::between(names[3], Some(0), [hip, knee], 0.086, 7., [[-90., 45.], [-45., 45.], [-50., 50.]]));
        parts.push(Part::between(names[4], Some(leg), [knee, ankle], 0.063, 3.7, [[-3., 125.], fixed, fixed]));
        parts.push(Part::between(
            names[5],
            Some(leg + 1),
            [ankle, [s * 0.114, 0.047, 0.135]],
            0.048,
            1.3,
            [[-40., 30.], [-12., 12.], [-18., 18.]],
        ));
    }
    parts
}
