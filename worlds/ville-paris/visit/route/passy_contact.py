# SPDX-FileCopyrightText: The osage contributors
# SPDX-License-Identifier: MIT OR Apache-2.0
"""Contact extraction for the opt-in S6 street batches, in scene metres."""


def terminal_cuts(extended):
    """Pinned road edge indices in order looking into the street."""
    cuts = [[*range(0,32,4),31]]
    if extended:
        cuts.extend(([2550,*range(2549,2520,-4)], [5806,*range(5805,5792,-4)]))
    return cuts


def street_contacts(name, meta, part, transform):
    if meta["passyWalk"] != 1:
        raise ValueError("unsupported street contact layout")
    points = [transform(p) for p in part.positions]
    indices = part.indices

    def shape(label, triangles):
        # Share identical corners across triangle seams, including paint cuts.
        vertices, ids = {}, []
        for triangle in triangles:
            ids.extend(vertices.setdefault(p, len(vertices)) for p in triangle)
        if not ids:
            raise ValueError("empty Passy contact")
        return dict(name="collider/passy-"+label, positions=[x for p in vertices for x in p], indices=ids)

    if name == "visual/Passy-avenue":
        paving, obstacles = [], []
        apron = 3*meta.get("apronFirst",len(indices)//3)
        if "apronFirst" in meta:
            cuts = terminal_cuts(meta.get("terminalCuts",1)==3)
            first = len(points)-2*sum(map(len,cuts))
            cursor = apron
            for cut in cuts:
                n = len(cut)
                expected = [first+j for i in range(n-1) for j in (i,i+n,i+n+1,i,i+n+1,i+1)]
                if (points[first+n:first+2*n]!=[points[j] for j in cut] or
                        list(indices[cursor:cursor+len(expected)])!=expected):
                    raise ValueError("unexpected terminal apron")
                cursor += len(expected)
                first += 2*n
            if (cursor!=len(indices) or meta.get("illustrativeApronMetres")!=.75 or
                    meta.get("terminalCuts",1)!=len(cuts)):
                raise ValueError("unexpected terminal layout")
        for i in range(0, len(indices), 3):
            tri = [points[k] for k in indices[i:i+3]]
            a, b, c = tri
            area = (b[2]-a[2])*(c[0]-a[0]) - (b[0]-a[0])*(c[2]-a[2])
            if 3*meta["postsFirst"] <= i < apron or abs(area) < 1e-6:
                obstacles.append(tri)
            else:
                paving.append(tri if area > 0 else tri[::-1])
        return [shape("avenue", paving), shape("kerbs", obstacles)]
    if name != "visual/Passy-blocks":
        raise ValueError("unknown street contact batch")
    strips, walls = [], []
    for lot in meta["lots"]:
        # Three end faces and eight wall/reveal faces precede the first pane.
        first = lot["glass"][0]-44
        a, b, c, d = points[first:first+4]
        if any(abs(p[1]+.5)>.001 for p in (a,b,c,d)):
            raise ValueError("unexpected shop pavement")
        strips.extend(((a,b,c),(a,c,d)))
        # A continuous barrier across the decorative doors and inset glass.
        top = lot["rows"]*3.2-.82
        left, right = (d[0],top,d[2]), (c[0],top,c[2])
        walls.extend(((d,c,right),(d,right,left)))
    return [shape("frontage", strips), shape("walls", walls)]
