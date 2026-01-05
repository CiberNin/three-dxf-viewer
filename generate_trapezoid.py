"""
Generate a DXF file with a trapezoid shape featuring:
- One rounded corner
- A round hole in the center
- A slot (rounded on one end) parallel to one non-parallel side

Uses ezdxf library for proper DXF handling including unit specification.
"""

import ezdxf
from ezdxf import units
import math

# Create a new DXF drawing (R2010 format for good compatibility)
doc = ezdxf.new('R2010')

# Set units to inches ($INSUNITS = 1)
doc.units = units.IN

# Create layers with different colors
doc.layers.add('OUTER', color=7)      # White
doc.layers.add('HOLES', color=5)      # Blue
doc.layers.add('SLOTS', color=3)      # Green

msp = doc.modelspace()

# Trapezoid dimensions (approximately 1 foot / 12 inches)
# ASYMMETRIC trapezoid - left side has steeper slope than right side
bottom_width = 14.0
top_width = 8.0
height = 10.0
corner_radius = 1.5

# Calculate trapezoid vertices (before rounding)
# Asymmetric: left offset is smaller (steeper slope), right offset is larger (shallower slope)
total_offset = bottom_width - top_width  # = 6.0
left_offset = 1.5   # steeper left slope
right_offset = total_offset - left_offset  # = 4.5, shallower right slope

p0 = (0, 0)                              # bottom-left (will be rounded)
p1 = (bottom_width, 0)                   # bottom-right
p2 = (bottom_width - right_offset, height)  # top-right (further inward)
p3 = (left_offset, height)               # top-left (less inward)

def normalize(v):
    length = math.sqrt(v[0]**2 + v[1]**2)
    return (v[0]/length, v[1]/length)

# Left edge direction (from p0 to p3, pointing up-right)
left_dir = normalize((p3[0] - p0[0], p3[1] - p0[1]))
bottom_dir = (1.0, 0.0)

# Inward normals
left_normal = (left_dir[1], -left_dir[0])
bottom_normal = (0.0, 1.0)

# Bisector direction
bisector = normalize((left_normal[0] + bottom_normal[0], left_normal[1] + bottom_normal[1]))

# Half angle between the two edges
dot = left_dir[0] * bottom_dir[0] + left_dir[1] * bottom_dir[1]
angle_between = math.acos(max(-1, min(1, dot)))
half_angle = angle_between / 2

# Distance from corner to arc center
dist_to_center = corner_radius / math.sin(half_angle)

# Arc center
arc_center = (p0[0] + bisector[0] * dist_to_center, p0[1] + bisector[1] * dist_to_center)

# Tangent points
tangent_bottom = (arc_center[0], 0)
t_proj = (arc_center[0] - p0[0]) * left_dir[0] + (arc_center[1] - p0[1]) * left_dir[1]
tangent_left = (p0[0] + t_proj * left_dir[0], p0[1] + t_proj * left_dir[1])

# Calculate bulge: tan(arc_angle / 4), positive for CCW arc
arc_angle = math.pi - angle_between
bulge = math.tan(arc_angle / 4)

# Build the outer trapezoid as a closed LWPOLYLINE
outer_points = [
    (tangent_bottom[0], tangent_bottom[1], 0, 0, 0),  # start, end width = 0 means default
    (p1[0], p1[1], 0, 0, 0),
    (p2[0], p2[1], 0, 0, 0),
    (p3[0], p3[1], 0, 0, 0),
    (tangent_left[0], tangent_left[1], 0, 0, bulge),  # bulge for rounded corner
]
msp.add_lwpolyline(outer_points, close=True, dxfattribs={'layer': 'OUTER'})

# Add center hole as a circle (blue color)
center_x = bottom_width / 2
center_y = height / 2
hole_radius = 0.75
msp.add_circle((center_x, center_y), hole_radius, dxfattribs={'layer': 'HOLES'})

# Add slot parallel to right non-parallel edge
slot_length = 3.0
slot_width = 0.5
slot_inset = 1.5

# Right edge direction (from p1 to p2)
right_edge = (p2[0] - p1[0], p2[1] - p1[1])
right_dir = normalize(right_edge)

# Perpendicular direction (pointing inward/left)
perp_dir = (-right_dir[1], right_dir[0])

# Slot center point
edge_midpoint = ((p1[0] + p2[0]) / 2, (p1[1] + p2[1]) / 2)
slot_center = (edge_midpoint[0] + perp_dir[0] * slot_inset,
               edge_midpoint[1] + perp_dir[1] * slot_inset)

# Slot endpoints
half_slot_body = (slot_length - slot_width) / 2
slot_end_round = (slot_center[0] + right_dir[0] * half_slot_body,
                  slot_center[1] + right_dir[1] * half_slot_body)
slot_end_flat = (slot_center[0] - right_dir[0] * half_slot_body,
                 slot_center[1] - right_dir[1] * half_slot_body)

# Half width perpendicular offset
hw = slot_width / 2

# Corner points
flat_corner1 = (slot_end_flat[0] + perp_dir[0] * hw, slot_end_flat[1] + perp_dir[1] * hw)
flat_corner2 = (slot_end_flat[0] - perp_dir[0] * hw, slot_end_flat[1] - perp_dir[1] * hw)
round_tangent1 = (slot_end_round[0] + perp_dir[0] * hw, slot_end_round[1] + perp_dir[1] * hw)
round_tangent2 = (slot_end_round[0] - perp_dir[0] * hw, slot_end_round[1] - perp_dir[1] * hw)

# Semicircle bulge = tan(pi/4) = 1, negative for CW arc
semicircle_bulge = -1.0

# Build slot as closed polyline
slot_points = [
    (flat_corner1[0], flat_corner1[1], 0, 0, 0),
    (round_tangent1[0], round_tangent1[1], 0, 0, semicircle_bulge),
    (round_tangent2[0], round_tangent2[1], 0, 0, 0),
    (flat_corner2[0], flat_corner2[1], 0, 0, 0),
]
msp.add_lwpolyline(slot_points, close=True, dxfattribs={'layer': 'SLOTS'})

# Save the DXF file
doc.saveas('trapezoid_v3.dxf')
print("DXF file saved as: trapezoid_v3.dxf")
print(f"Trapezoid size: {bottom_width}\" x {height}\" (approximately 1 foot)")
print(f"Units: INCHES ($INSUNITS = 1)")
print(f"Features: rounded corner (r={corner_radius}\"), center hole (r={hole_radius}\"), slot ({slot_length}\" x {slot_width}\")")
print(f"Outer bulge: {bulge}, Slot bulge: {semicircle_bulge}")
