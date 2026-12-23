Objective

Improve the character movement, NPC interactions, portal selection area, boss difficulty, lava-level combat mechanics, and finishing animations in the game to make everything feel more realistic, immersive, and polished.

Tasks

1. Realistic Stepping and Obstacle Movement

* When the player walks toward a small obstacle that they could realistically step over, make the character automatically perform a natural stepping animation.
* The character should physically lift their legs and step over the obstacle instead of teleporting or instantly snapping onto the other side or top of it.
* For slightly taller obstacles, allow the character to perform a natural jumping animation.
* Make sure the character’s feet, legs, and body move correctly throughout the animation.
* Smoothly transition back into normal walking or running after clearing the obstacle.
* Apply this behavior to appropriate obstacles throughout the game.

2. NPC Dialogue

* Give NPCs throughout the game actual dialogue.
* When the player approaches an NPC, allow the NPC to interact with the player through dialogue.
* Make conversations feel natural and appropriate to the plaza environment.
* Give different NPCs their own dialogue rather than having everyone say the exact same thing.

3. Portal Selection Podium and Stairs

* Improve the large podium area where players approach and select portals to travel to different levels.
* Add physical stairs leading up to the podium.
* Make the stairs fully walkable so the player can naturally walk up and down them.
* Do not make the player teleport or snap to the top of the stairs.
* Implement realistic stair-climbing animations with proper leg movement and foot placement.
* Make sure the character transitions smoothly between walking on flat ground and climbing stairs.
* Ensure the player can move naturally across the entire podium area and interact with portals once they reach the top.

4. Lava Level Boss Damage and Difficulty

* Change the way the Level One boss interacts with lava in the lava level.
* Make the boss take some damage when exposed to lava, but don’t let the lava completely cancel out or prevent sword hits from registering.
* Lava damage and sword damage should work independently and correctly.
* Make the Level One boss slightly harder to defeat.
* Adjust the boss’s health or durability enough to make the fight more challenging without making it unnecessarily difficult.
* Make sure the boss still responds properly to every successful sword hit.
* Ensure the boss can still be defeated normally.

5. Final-Hit Sword Finishing Animation

* Create a special sword finishing animation that can only activate on the final successful hit that defeats a target.
* This mechanic should work against all applicable enemies, including:
    * Other players.
    * Regular monsters.
    * Bosses.
    * Any other damageable characters.
* The finishing animation should involve the sword passing through the target’s midsection in a stylized, non-graphic game animation, followed by the player pulling the sword back out.
* Make the animation feel physical and weighty, with noticeable resistance during the movement.
* Take inspiration from the physical weapon interactions and resistance-based animations in Blade & Sorcery: Nomad.
* Make the sword movement feel connected to the target rather than looking like it simply passes through without interaction.
* Include appropriate character reactions and animation timing.
* Only activate this special animation when the hit actually defeats the target.
* Normal sword hits must continue working exactly as they do now.
* Do not trigger the finishing animation on hits that leave the target alive.
* Make sure the animation works correctly with different enemy sizes and boss models.
* Prevent the animation from causing characters, swords, or other objects to clip through each other.

Overall Requirements

* Preserve the existing game environment, art style, characters, and overall design.
* Use smooth, realistic animations rather than sudden position changes.
* Make sure all new movement and combat systems work with the existing character controller and combat system.
* Avoid breaking existing movement, jumping, collision detection, NPC behavior, boss mechanics, sword combat, or portal functionality.
* Ensure all animations look natural from the player’s perspective.
* Do not remove or replace existing features unless specifically required above.
* Optimize the new animations and mechanics so they perform smoothly.

Final Result

Deliver a fully implemented and working update to the existing game.

The update must include:

* Realistic obstacle-stepping and jumping.
* Interactive NPC dialogue.
* Walkable portal podium stairs with realistic climbing animations.
* Improved lava damage mechanics.
* A slightly more challenging Level One boss.
* Special physical sword finishing animations that activate exclusively on the final hit.

Do not just describe how these features could work. Actually implement them in the existing game code. Preserve all existing functionality and make sure the new features work together correctly.