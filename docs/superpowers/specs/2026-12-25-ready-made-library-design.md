# Level editor: ready-made objects

## Why

The owner wants cities, suburbs and forts ("a city with skyscrapers, a 'valley' with a suburbia next to it, a fort"). Block building and saved objects let them build each piece; this adds pieces already built. It is the last of the three map maker steps.

## Goals

- Twelve pieces in the Objects panel, picked, turned, flipped and stamped like a saved object.
- Pieces in three groups: City (skyscraper, office block, apartment block), Suburb (small house, two-storey house, garage, tree, fence), Fort (wall section, corner tower, gatehouse, castle keep; not plain "Keep", which is the marker tool).

## Sizes

The owner asked for double the first sketch. A ball is about 2 blocks tall.

- Doors 4 wide and 6 high, walls 2 thick, one floor 8.
- Skyscraper 60 tall.
- No piece is wider or deeper than 64 (the object limit).

A Small 3D map is 64 high and a Large one 80, so tall pieces on raised ground are cut off at the sky, as any stamp is.

## Not in this piece

Valleys and hills (stamping only adds blocks; use Raise and Lower), sharing or exporting, new materials, any change to the map format or matches.

## Approaches

**Recipes in code** (chosen): each piece is a few box fills. Easy to test and tweak.
**Shipped saved objects:** the owner builds them and they are checked in as data. Needs an export feature first and the owner's time.

## Behaviour

- Ready-made pieces are listed by group under the saved objects. They cannot be renamed or deleted.
- On side view maps they stamp flat, showing their front (the +z face), so each front has windows or openings that read from the side. A door or slit has wood behind it, which is what shows in its place.
