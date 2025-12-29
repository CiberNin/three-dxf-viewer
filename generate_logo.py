#!/usr/bin/env python3
"""
Generate a simple logo as a 4x3 inch PDF with at least 2 distinct colors.
Uses reportlab for PDF generation.

Usage:
    pip install reportlab
    python generate_logo.py [output_path]
"""

import sys
from reportlab.lib.pagesizes import inch
from reportlab.lib.colors import HexColor
from reportlab.pdfgen import canvas
from reportlab.lib.units import inch as INCH

# Page size: 4x3 inches
PAGE_WIDTH = 4 * INCH
PAGE_HEIGHT = 3 * INCH

# Colors
PRIMARY_COLOR = HexColor("#2563eb")    # Blue
SECONDARY_COLOR = HexColor("#f97316")  # Orange
ACCENT_COLOR = HexColor("#1e293b")     # Dark slate

def draw_logo(c):
    """Draw a geometric logo with multiple colors. No background (transparent)."""

    # Center of the page
    cx = PAGE_WIDTH / 2
    cy = PAGE_HEIGHT / 2

    # NO white background - leave transparent

    # Draw outer ring (blue)
    c.setStrokeColor(PRIMARY_COLOR)
    c.setLineWidth(8)
    c.circle(cx, cy, 0.9 * INCH, stroke=1, fill=0)

    # Draw inner geometric shape - stylized "M" for Millwright (orange filled)
    c.setFillColor(SECONDARY_COLOR)
    c.setStrokeColor(ACCENT_COLOR)
    c.setLineWidth(2)

    # Create an abstract gear/cog shape
    import math

    # Outer gear teeth
    num_teeth = 8
    outer_r = 0.7 * INCH
    inner_r = 0.5 * INCH
    tooth_depth = 0.12 * INCH

    path = c.beginPath()
    for i in range(num_teeth * 2):
        angle = (i * math.pi) / num_teeth
        if i % 2 == 0:
            r = outer_r
        else:
            r = outer_r - tooth_depth
        x = cx + r * math.cos(angle)
        y = cy + r * math.sin(angle)
        if i == 0:
            path.moveTo(x, y)
        else:
            path.lineTo(x, y)
    path.close()
    c.drawPath(path, stroke=1, fill=1)

    # Center dot (blue) - no inner white circle, just the center dot
    c.setFillColor(PRIMARY_COLOR)
    c.circle(cx, cy, 0.15 * INCH, stroke=0, fill=1)

    # Draw corner accents (orange triangles)
    c.setFillColor(SECONDARY_COLOR)

    # Top-left corner
    path = c.beginPath()
    path.moveTo(0, PAGE_HEIGHT)
    path.lineTo(0.4 * INCH, PAGE_HEIGHT)
    path.lineTo(0, PAGE_HEIGHT - 0.4 * INCH)
    path.close()
    c.drawPath(path, stroke=0, fill=1)

    # Top-right corner
    path = c.beginPath()
    path.moveTo(PAGE_WIDTH, PAGE_HEIGHT)
    path.lineTo(PAGE_WIDTH - 0.4 * INCH, PAGE_HEIGHT)
    path.lineTo(PAGE_WIDTH, PAGE_HEIGHT - 0.4 * INCH)
    path.close()
    c.drawPath(path, stroke=0, fill=1)

    # Bottom-left corner
    path = c.beginPath()
    path.moveTo(0, 0)
    path.lineTo(0.4 * INCH, 0)
    path.lineTo(0, 0.4 * INCH)
    path.close()
    c.drawPath(path, stroke=0, fill=1)

    # Bottom-right corner
    path = c.beginPath()
    path.moveTo(PAGE_WIDTH, 0)
    path.lineTo(PAGE_WIDTH - 0.4 * INCH, 0)
    path.lineTo(PAGE_WIDTH, 0.4 * INCH)
    path.close()
    c.drawPath(path, stroke=0, fill=1)

    # Add text below logo
    c.setFillColor(ACCENT_COLOR)
    c.setFont("Helvetica-Bold", 14)
    text = "MILLWRIGHT"
    text_width = c.stringWidth(text, "Helvetica-Bold", 14)
    c.drawString(cx - text_width / 2, cy - 1.2 * INCH, text)


def main():
    output_path = sys.argv[1] if len(sys.argv) > 1 else "logo.pdf"

    c = canvas.Canvas(output_path, pagesize=(PAGE_WIDTH, PAGE_HEIGHT))
    draw_logo(c)
    c.save()

    print(f"Generated {output_path} ({PAGE_WIDTH/INCH}x{PAGE_HEIGHT/INCH} inches)")


if __name__ == "__main__":
    main()
