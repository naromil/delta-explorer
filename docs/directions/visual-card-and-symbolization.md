# Visual Card and Symbolization

*Written 2026-11-30*

In Delta Explorer, having powerful visual cards is most essential to complement with the plain text in visual-aided learning. This essay addresses how a visual card script language system should be designed to support **creating versatile and flexible visual styles easily**. On top of that, while supporting as many kinds of representations as possible, the motifs used should stay relatively simple and predictable, and consistent with the theme, so as to imply a sense of familiarity to users.

## Requirements, Components, Primitive Objects

We need to consider which subjects of study are relevant in DEX. First, I personally have the need to learn math and computer science (graph theory, linear algebra, dynamic programming, data structure, discrete math and combinatorics) and math (calculus, function, algebra, number theory). The kinds of visuals involve **graphs, matrices (or 2D arrays), coordinate systems, geometrical shapes, texts and latex, control bars and buttons, as well as the way to animate them (possibly frame by frame)**. Among them, graphs can be used as the root frame and can arrange the others inside, like `canvas` in JavaFX. Other subjects include literature, language, philosophy, humanities, music, arts, natural sciences. For these, considering the purpose of DEX, just concept maps are enough. We can simply use `mermaid` or my graphs for that.

The graphs should be consisted of any number of elements. Each graph's elements can by default be arranged automatically like `mermaid`, or use absolute coordinates (for geometrical arrangement), or relative coordinates in relation to another known element (such that matrix and array arrangements can be imitated). Each element can be a primitive object or be another component. Primitive objects include small circles like the vertices in graph theory, boxes, texts, etc. There are also lines and arrows that can be conveniently connected between any two elements. Primitive geometrical shapes like these can also be laid arbitrarily, if the graph is not set to automatic.

The primitive objects can have any number of properties. They can have text fields, which can be displayed as labels, descriptions, and custom fields. These properties, and object non-text properties, such as positions, sizes or rotations can also be assigned variables, so complicated graphs can be constructed and interacted with using control bars and buttons. The properties that are shown in some way can only be displayed automatically based on the predefined object behavior, i.e., the model cannot define the position of the labels, for ease of writing. The colors or looks of objects are predefined, and should look consistent yet distinguishable from one another, to evoke users' familiarity.

Sometimes there are really difficult and arbitrary diagrams to represent, such a circuit diagram. They can, however, be reached through complex script and positional coding. Considering that the AI usage for learning purposes are substantially lower than that for coding, both in generating answers and visual cards, the cost of doing this is not considered a restraint. Therefore, it is only important to ensure quality of this type of usage. We may extend the freedom the AI memory system have, so that the AI may be instructed to save the way of coding a custom type of diagrams into a skill file. Most users do not need one, so this can be done whenever needed.

## Additional Features

Visuals can be animated in any ways by having any number of stages. If have, each stage other than the root can be represented by a completely different component than the root one. They can also inherit from the root or from another stage, and then they only need to describe the changes. Different durations can be set for each stage. After that, we can play the visual card by going through different stages. One common application is that the AI may also define a sequence of elements to highlight, like the visual cards current do (Dec 04), and add captions below to narrate. For some cases where stages may not help as much, control bars can help play decent animations when the scenes can already adjust with the variable.

To better help the AI perceive the overall look of the visual card they are creating, it is necessary to have a tool through which they temporarily convert a visual card into an image and see the image.

This script language should be designed to be simple, predictable, and not error-prone, so AI can pick it up quickly with smaller docs. Each component should have a default view, like the graph using small circles as elements, so unneeded details can be avoided.

## References

- [Notation as a Tool of Thought](https://www.eecg.utoronto.ca/~jzhu/csc326/readings/iverson.pdf) — Kenneth Iverson, 1979 (Turing Award lecture)
- [Kill Math](https://worrydream.com/KillMath/) — Bret Victor, 2011
- [A Layered Grammar of Graphics](https://vita.had.co.nz/papers/layered-grammar.html) — Hadley Wickham, 2010
