"""Centerline traced from the official JCC karting layout outline (image pixel coords, y down).

Points were read off the red stroke of the layout image row by row (stroke ~4 px wide,
centre of each run taken). Order: start of the top straight heading +x, i.e. the
order in which you'd follow the line clockwise on screen. Driving direction is decided
separately from the onboard video (see analyze_layout.py).
"""
PTS = [
    # top straight
    (32, 77.5), (60, 77.5), (100, 77.5), (140, 77.5), (155, 78),
    # bend down into the right-hand diagonal
    (161, 80), (164, 84), (166, 89),
    (170, 97), (174, 105), (178, 113),
    # V hairpin
    (182, 116), (186, 115),
    (190, 110), (188, 100), (185, 90), (182, 82),
    (183, 77), (188, 75.5),
    # top-right straight
    (200, 75.5), (220, 75.5), (232, 76),
    (236, 79), (236.5, 85), (236, 90),
    # kink
    (234, 93), (228, 96), (220, 99), (213, 102), (211, 105),
    (210.5, 112), (210.5, 120), (210, 124),
    (208, 127), (204, 128),
    # short bottom-right straight
    (195, 128), (185, 128), (178, 127.5),
    (172, 126), (166, 124), (162, 121.5), (159, 119), (157, 116),
    (156, 110), (155, 100), (154, 95),
    (152, 91), (149, 89), (144, 88.5),
    # inner top segment
    (130, 88.5), (115, 88.5), (106, 88.5),
    (102, 89.5), (100, 92), (98, 95),
    (90, 96), (80, 96), (73, 96),
    # hump / lollipop
    (70, 93), (68, 90), (65, 88), (61, 87.5), (57, 88), (53, 90), (50, 93),
    (48.5, 98), (48.5, 104), (49.5, 109), (52, 113),
    (55, 115.5), (60, 115), (66, 113),
    # long diagonal
    (75, 110.5), (85, 108), (95, 105), (105, 102), (115, 99),
    # hairpin
    (121, 97.5), (126, 97), (131, 98.5), (134, 101),
    (136, 106), (137, 112), (137, 118),
    (135, 123), (131, 126), (126, 127.5),
    # main bottom straight
    (110, 127.5), (80, 127.5), (50, 127.5), (32, 127.5),
    (27, 126), (24.5, 122), (23.5, 116),
    (23.5, 100), (23.5, 88),
    (24.5, 82), (27, 79),
]
