import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { motion, AnimatePresence } from "framer-motion";
import { UserPlus, Pencil, Trash2, Phone, Users, Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import MobileLayout from "@/components/layout/MobileLayout";
import ScreenHeader from "@/components/layout/ScreenHeader";
import { useFamilyMembers, type FamilyMember } from "@/hooks/useFamilyMembers";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";

const FamilyMembersScreen = () => {
  const navigate = useNavigate();
  const { members, removeMember } = useFamilyMembers();
  const [deleteId, setDeleteId] = useState<string | null>(null);

  const handleDelete = async () => {
    if (deleteId) {
      await removeMember(deleteId);
      setDeleteId(null);
    }
  };

  const goToAdd = (editMember?: FamilyMember) => {
    navigate("/add-family-member", {
      state: {
        editMember: editMember || null,
        returnTo: "/family-members",
      },
    });
  };

  return (
    <MobileLayout showNav={false} className="bg-muted/40">
      <ScreenHeader
        title="Family Members"
        rightAction={
          <Button variant="ghost" size="icon" aria-label="Add family member" title="Add family member" onClick={() => goToAdd()}>
            <UserPlus className="w-5 h-5" />
          </Button>
        }
      />

      <div className="px-4 pb-32">
        <section className="flex items-center gap-4 py-6">
          <div className="flex h-14 w-14 shrink-0 items-center justify-center rounded-full bg-accent text-primary">
            <Users className="h-7 w-7" />
          </div>
          <div className="min-w-0">
            <p className="text-xs font-semibold uppercase tracking-widest text-muted-foreground">Your family</p>
            <h2 className="mt-1 text-2xl font-bold text-foreground">Care for everyone</h2>
            <p className="mt-1 text-sm text-muted-foreground">{members.length} {members.length === 1 ? "member" : "members"} saved</p>
          </div>
        </section>
        {members.length === 0 ? (
          <motion.div
            initial={false}
            animate={{ opacity: 1, y: 0 }}
            className="flex flex-col items-center justify-center py-12 text-center"
          >
            <div className="w-20 h-20 rounded-full bg-accent flex items-center justify-center mb-4">
              <Users className="w-10 h-10 text-primary" />
            </div>
            <h3 className="text-lg font-semibold text-foreground mb-1">No Family Members</h3>
            <p className="text-sm text-muted-foreground mb-6 max-w-[260px]">
              Add family members to quickly book tests for them.
            </p>
            <Button variant="hero" onClick={() => goToAdd()}>
              <UserPlus className="w-4 h-4" />
              Add Member
            </Button>
          </motion.div>
        ) : (
          <div className="space-y-3">
            <AnimatePresence mode="popLayout">
              {members.map((member) => (
                <motion.div
                  key={member.id}
                  layout
                  initial={false}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, x: -100 }}
                  transition={{ delay: 0}}
                  className="overflow-hidden rounded-lg border border-border bg-card p-4 shadow-sm"
                >
                  <div className="flex items-start gap-3">
                    <div className="w-12 h-12 rounded-full bg-accent flex items-center justify-center shrink-0">
                      <span className="text-lg font-bold text-primary">
                        {member.fullName.charAt(0).toUpperCase()}
                      </span>
                    </div>
                    <div className="flex-1 min-w-0">
                      <div className="flex flex-wrap items-center gap-2 mb-1">
                        <h3 className="font-semibold text-foreground break-words min-w-0 [overflow-wrap:anywhere]">{member.fullName}</h3>
                        <Badge variant="soft" className="text-xs max-w-full whitespace-normal break-words">
                          {member.relationship === "Other" ? member.customRelationship : member.relationship}
                        </Badge>
                      </div>
                      <div className="flex items-center gap-3 text-sm text-muted-foreground">
                        <span>{member.age} yrs</span>
                        <span>•</span>
                        <span>{member.gender}</span>
                      </div>
                      <div className="flex items-center gap-1.5 mt-1 text-sm text-muted-foreground">
                        <Phone className="w-3.5 h-3.5" />
                        <span>+91 {member.phone}</span>
                      </div>
                    </div>
                    <div className="flex flex-col items-center gap-1 shrink-0">
                      <Button
                        variant="ghost"
                        size="icon"
                        className="h-9 w-9"
                        aria-label={`Edit ${member.fullName}`}
                        title="Edit member"
                        onClick={() => goToAdd(member)}
                      >
                        <Pencil className="w-4 h-4 text-muted-foreground" />
                      </Button>
                      <Button
                        variant="ghost"
                        size="icon"
                        className="h-9 w-9"
                        aria-label={`Remove ${member.fullName}`}
                        title="Remove member"
                        onClick={() => setDeleteId(member.id)}
                      >
                        <Trash2 className="w-4 h-4 text-destructive" />
                      </Button>
                    </div>
                  </div>
                </motion.div>
              ))}
            </AnimatePresence>

          </div>
        )}
      </div>

      {members.length > 0 && (
        <div className="fixed bottom-0 left-0 right-0 z-40 mx-auto w-full border-t border-border bg-card px-4 py-4 safe-area-bottom md:max-w-[430px]">
          <Button variant="hero" className="h-12 w-full rounded-lg" onClick={() => goToAdd()}>
            <Plus className="h-4 w-4" /> Add Family Member
          </Button>
        </div>
      )}

      <AlertDialog open={!!deleteId} onOpenChange={(open) => !open && setDeleteId(null)}>
        <AlertDialogContent className="w-[calc(100%-2rem)] max-w-sm rounded-lg">
          <AlertDialogHeader>
            <AlertDialogTitle>Remove Family Member?</AlertDialogTitle>
            <AlertDialogDescription>
              This action cannot be undone. The member will be removed from your list.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={handleDelete} className="bg-destructive text-destructive-foreground hover:bg-destructive/90">
              Remove
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </MobileLayout>
  );
};

export default FamilyMembersScreen;
