# Limitations

formula-city is a visualizer with a small formula engine, not a spreadsheet replacement. Honest list:

- **Functions:** only SUM, AVERAGE, MIN, MAX, COUNT, IF, ROUND, ABS and IFERROR. Anything else evaluates to `#NAME?` (and shows up as a cracked building).
- **Operators:** `+ - * / ^ &`, comparisons, unary minus, percent (`5%`) and parentheses. No whole-column refs (`A:A`), no named ranges, no 3D refs.
- **First sheet only** when reading an .xlsx. It is the first sheet listed in `workbook.xml` (resolved through its relationships file); if that cannot be read, the lowest-numbered `sheetN.xml` is used.
- **No shared formulas or array formulas.** Those cells are loaded as their cached values (the app tells you how many).
- **Cross-sheet references are not evaluated.** They are drawn as a pipe from the edge of the city and read as 0 in arithmetic.
- **Values only from text and numbers.** Dates are plain serial numbers, and there is no number formatting, so a cell typed as `8%` shows `0.08`, and currency cells show raw values.
- **Cached results in the file are ignored** for normal formulas: everything is recomputed by this engine, so results can differ from Excel in edge cases (text-to-number coercion, floating point at the 15th digit).
- **Safety caps:** a shared link may inflate to at most 1 MB of text, and each part of an .xlsx to 20 MB (inflation is aborted as it streams). Only the first 5000 cells are loaded, and the app says so. Cached booleans and errors in an .xlsx become `=TRUE`, `=FALSE` or `=#DIV/0!` style formulas. Range lookups walk only the range's rectangle or the cell set, whichever is smaller.
- **Size:** built for hundreds of cells. Beyond about 300 buildings the renderer drops window and gradient detail, and the hidden keyboard list is capped at 600 cells. The paste format caps at 5000 cells.
- **Error codes:** `#CIRC!` and `#ERROR!` (syntax error) are this app's own labels, not Excel's.
- **Screen readers:** the city is a canvas. A hidden list of buttons (Tab, Enter) and a live region give the same information as text, but it is not a full spreadsheet grid.
