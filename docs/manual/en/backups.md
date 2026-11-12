# Backups (offline edition)

On the offline edition, your data lives on the hotel's PC. Pahuna backs it up for you.

## What happens by itself

- **Every night** Pahuna makes a backup on the PC (in `C:\ProgramData\Pahuna\backups`). If the PC was off at night, it backs up within the hour after it starts.
- The last **14** backups are kept.
- **Whenever the PC is online**, the hotel's data is also sent to Cynatech's cloud (every few minutes). Guest passports, Form C, ID photos and passwords never leave the PC.

## Keep a second copy (strongly recommended)

A PC can be stolen, or its disk can fail. Keep a copy on a pen drive or a second disk.

Cynatech sets this up at installation with `pahuna-local backup-copy E:\PahunaBackups` (E: is the pen drive). After that, every nightly backup is also copied there, with the key that opens guest IDs.

- Keep the pen drive plugged in, or plug it in once a week.
- Keep it somewhere safe: whoever has it can read your hotel's data.

## Check your backups

The owner summary shows **Last backup on the PC**. Cynatech also sees on their screen when a hotel's backup is old or has no second copy, and calls you.

## Restore after a PC is lost or broken

Call Cynatech. They install Pahuna on the new PC, move your licence to it, and restore the latest backup (from your pen drive or the cloud copy). Nothing you need to do on the old PC.

## A power cut

Use a UPS for the PC. Every bill and check-in is saved the moment you press the button, so a power cut doesn't lose finished work. Anything half-typed on the screen is lost.
