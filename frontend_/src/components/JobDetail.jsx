// File: DJB_/frontend_/src/components/JobDetail.jsx
// FINAL VERSION: Includes Arbitrator Dispute Resolution, Chat Integration, Action Handlers

import React, { useState, useEffect, useCallback, useRef } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import { formatEther, ZeroAddress, isAddress } from 'ethers';
import { useWeb3Context } from '../contexts/Web3Context';
import io from 'socket.io-client';
import './JobDetail.css'; // Base styles - Make sure this file exists and is styled
import './Chat.css';      // Chat styles - Make sure this file exists and is styled

// --- Socket Configuration ---
const SOCKET_URL = process.env.REACT_APP_SOCKET_URL || 'http://localhost:3001';

// --- IPFS Configuration ---
const IPFS_GATEWAY = process.env.REACT_APP_IPFS_GATEWAY || 'https://ipfs.io';
const PINATA_JWT = process.env.REACT_APP_PINATA_JWT; // Ensure this is set in your .env file

// --- Helper Function ---
const shortenAddress = (address) => {
    if (!address || typeof address !== 'string' || address === ZeroAddress) return 'None';
    if (address.length < 10) return address;
    return `${address.substring(0, 6)}...${address.substring(address.length - 4)}`;
};

// --- Status Map & Colors ---
const JobStatus = { 0: 'OPEN', 1: 'ASSIGNED', 2: 'AWAITING_APPROVAL', 3: 'COMPLETED', 4: 'REFUNDED', 5: 'DISPUTED', 6: 'DELETED' };
const getStatusColor = (status) => {
    const statusLower = status?.toLowerCase().replace('_', '');
    switch (statusLower) {
        case 'open': return '#2ecc71'; // Green
        case 'assigned': return '#f39c12'; // Orange
        case 'awaitingapproval': return '#3498db'; // Blue
        case 'completed': return '#9b59b6'; // Purple
        case 'refunded': return '#7f8c8d'; // Gray
        case 'disputed': return '#e74c3c'; // Red
        case 'deleted': return '#343a40'; // Dark Gray
        default: return '#bdc3c7'; // Light Gray
    }
};
// --- End Status mapping ---

// --- IPFS Fetch Function ---
async function fetchIPFSJson(cid, type = "Data") {
    if (!cid || typeof cid !== 'string' || cid.length < 10) {
        console.warn(`Invalid CID for IPFS fetch (${type}):`, cid);
        return null;
    }
    const baseGateway = IPFS_GATEWAY.endsWith('/') ? IPFS_GATEWAY.slice(0, -1) : IPFS_GATEWAY;
    const url = `${baseGateway}/ipfs/${cid}`;

    try {
        console.log(`Workspaceing ${type} from IPFS:`, url); // Corrected typo
        const response = await fetch(url);
        if (!response.ok) {
            const errorText = await response.text().catch(() => 'Could not read error response');
            throw new Error(`IPFS fetch failed (${response.status}) for ${type}. Response: ${errorText.substring(0, 100)}...`);
        }
        const data = await response.json();
        console.log(`IPFS fetch response (${type}):`, data);
        return data;
    } catch (error) {
        console.error(`Failed to fetch/parse ${type} from IPFS CID ${cid}:`, error);
        // Return a specific error object or null
        return { error: `Failed to load ${type} from IPFS. Please check the CID and network.`, details: error.message };
        // return null;
    }
}

// --- IPFS Upload Function ---
const uploadToPinata = async (dataToPin, metadataName = "JobApplication") => {
    if (!PINATA_JWT) { console.error("IPFS Error: Pinata JWT missing in environment variables."); throw new Error("IPFS configuration error (JWT missing)"); }
    console.log(`Uploading ${metadataName} to Pinata...`);
    try {
        const response = await fetch('https://api.pinata.cloud/pinning/pinJSONToIPFS', {
             method: 'POST',
             headers: {
                 'Content-Type': 'application/json',
                 'Authorization': `Bearer ${PINATA_JWT}`
             },
             body: JSON.stringify({
                 pinataMetadata: { name: `${metadataName}_${Date.now()}` },
                 pinataContent: dataToPin
             })
         });
         if (!response.ok) {
             const errorData = await response.json().catch(() => ({ error: { reason: "Unknown Pinata API error" } }));
             console.error("Pinata API Error Response:", errorData);
             throw new Error(`Pinata API Error (${response.status}): ${errorData.error?.reason || response.statusText}`);
         }
         const result = await response.json();
         if (!result.IpfsHash) {
             console.error("Pinata response missing IpfsHash:", result);
             throw new Error("CID (IpfsHash) not found in Pinata response.");
         }
         console.log("Pinata upload successful, CID:", result.IpfsHash);
         return result.IpfsHash;
     } catch (error) {
         console.error("IPFS Upload to Pinata failed:", error);
         throw new Error(`IPFS Upload Failed: ${error.message}`); // Re-throw for handler
     }
};
// --- End IPFS ---


function JobDetail() {
    // --- Hooks ---
    const { jobId } = useParams(); // Get job ID from URL
    const navigate = useNavigate(); // For navigating back or on actions
    const { contract, account, provider, setError, signer } = useWeb3Context(); // Get Web3 context
    const socketRef = useRef(null); // Ref to store the socket instance
    const chatEndRef = useRef(null); // Ref to scroll chat to bottom

    // --- Core State ---
    const [job, setJob] = useState(null); // Holds the main job data from the contract
    const [jobDescription, setJobDescription] = useState(null); // Holds description fetched from IPFS
    const [applicants, setApplicants] = useState([]); // List of applicants { applicantAddress, applicationCID }
    const [selectedApplicantDetails, setSelectedApplicantDetails] = useState(null); // Text content of selected application from IPFS

    // --- Loading States ---
    const [loading, setLoading] = useState(true); // Overall loading state for initial fetch
    const [loadingDescription, setLoadingDescription] = useState(false); // Loading state for IPFS description fetch
    const [loadingApplicants, setLoadingApplicants] = useState(false); // Loading state for fetching applicant logs
    const [loadingAppData, setLoadingAppData] = useState(false); // Loading state for fetching specific applicant details from IPFS

    // --- Action/UI State ---
    const [actionLoading, setActionLoading] = useState(null); // Tracks which button action is processing (e.g., 'ASSIGN_JOB')
    const [actionError, setActionError] = useState(''); // Error message from actions/fetches
    const [actionSuccess, setActionSuccess] = useState(''); // Success message from actions
    const [showApplyModal, setShowApplyModal] = useState(false); // Controls visibility of the application submission modal
    const [applicationText, setApplicationText] = useState(''); // Text input for the application modal

    // --- Chat State ---
    const [chatMessages, setChatMessages] = useState([]); // Array of chat message objects
    const [newMessage, setNewMessage] = useState(''); // Input state for new chat message
    const [isChatConnected, setIsChatConnected] = useState(false); // Tracks socket connection status

    // --- Permissions & Status State ---
    const [isEmployer, setIsEmployer] = useState(false); // Is the current user the job employer?
    const [isAssignedFreelancer, setIsAssignedFreelancer] = useState(false); // Is the current user the assigned freelancer?
    const [isJobDisputedState, setIsJobDisputedState] = useState(false); // Is the job status DISPUTED?
    const [isAwaitingApprovalState, setIsAwaitingApprovalState] = useState(false); // Is the job status AWAITING_APPROVAL?

    // --- Dispute Resolution State ---
    const [contractOwner, setContractOwner] = useState(null); // Stores the contract owner address (arbitrator)
    const [isArbitrator, setIsArbitrator] = useState(false);   // Is the current user the contract owner/arbitrator?

    // --- Chat Helper ---
    // Scrolls the chat window to the bottom whenever messages change
    const scrollToBottom = () => { chatEndRef.current?.scrollIntoView({ behavior: "smooth" }); };
    useEffect(() => { scrollToBottom(); }, [chatMessages]);

    // --- Socket Connection Effect ---
    useEffect(() => {
        // Determine if the chat should be active based on job status and user role
        const shouldChatBeActive = job && account &&
            (job.rawStatus === 1 || job.rawStatus === 2 || job.rawStatus === 5) && // ASSIGNED, AWAITING_APPROVAL, or DISPUTED
            (isEmployer || isAssignedFreelancer || isArbitrator); // Employer, Freelancer, or Arbitrator can chat

        if (shouldChatBeActive) {
            // Connect if chat should be active and socket isn't already connected
            if (!socketRef.current) {
                console.log(`[Chat Setup] Attempting to connect socket for job ${jobId}... User: ${account}`);
                const newSocket = io(SOCKET_URL, {
                    query: { userId: account, jobId: jobId }, // Pass user/job IDs for room joining
                    reconnectionAttempts: 5, // Optional: Limit reconnection attempts
                    timeout: 10000,          // Optional: Connection timeout
                });
                socketRef.current = newSocket;

                // Socket event listeners
                newSocket.on('connect', () => {
                    setIsChatConnected(true);
                    console.log(`[Chat Connect] Socket connected: ${newSocket.id}`);
                    // Optionally join a room explicitly if needed by backend logic
                    // newSocket.emit('joinRoom', { userId: account, jobId: jobId });
                });
                newSocket.on('disconnect', (reason) => {
                    setIsChatConnected(false);
                    console.log(`[Chat Disconnect] Socket disconnected: ${reason}`);
                    if (reason === 'io server disconnect') { // Server initiated disconnect
                        newSocket.connect(); // Attempt to reconnect manually
                    }
                    // socketRef.current = null; // Keep ref for potential reconnect? Decide based on strategy.
                });
                newSocket.on('connect_error', (error) => {
                    console.error('[Chat Connect Error]', error);
                    setIsChatConnected(false);
                    setActionError(`Chat connection failed: ${error.message}`);
                    socketRef.current = null; // Clear ref on connection error
                });
                newSocket.on('receiveMessage', (message) => {
                     console.log('[Chat Receive Message] Raw:', message);
                     if (message && message.sender && message.text && message.timestamp && message.jobId === job.id.toString()) { // Basic validation + check jobId match
                         // Determine sender display name for UI
                         let senderDisplay = shortenAddress(message.sender);
                         if (job && message.sender?.toLowerCase() === job.employer?.toLowerCase()) {
                             senderDisplay += ' (Employer)';
                         } else if (job && job.freelancer !== 'None' && message.sender?.toLowerCase() === job.freelancer?.toLowerCase()) {
                             senderDisplay += ' (Freelancer)';
                         } else if (contractOwner && message.sender?.toLowerCase() === contractOwner?.toLowerCase()) {
                             senderDisplay += ' (Arbitrator)';
                         }
                         console.log(`[Chat Receive Message] Processed: Sender: ${senderDisplay}, Text: ${message.text}`);
                         setChatMessages((prev) => [...prev, { ...message, senderDisplay }]); // Add message with display name
                     } else {
                         console.warn("[Chat Receive Message] Received invalid or mismatched message structure:", message);
                     }
                });
                // Optional: Handle other events like room status, errors etc.
                // newSocket.on('chatError', (errorMessage) => { setActionError(`Chat Error: ${errorMessage}`); });

            }
        } else {
            // Disconnect if chat should not be active and socket exists
            if (socketRef.current) {
                console.log('[Chat Cleanup] Conditions not met. Disconnecting socket...');
                socketRef.current.disconnect();
                socketRef.current = null;
                setIsChatConnected(false);
                setChatMessages([]); // Clear messages when chat becomes inactive
            }
        }

        // Cleanup function: Disconnect socket when component unmounts or dependencies change requiring disconnection
        return () => {
            if (socketRef.current) {
                console.log('[Chat Cleanup] Component unmounting/deps changing. Disconnecting socket...');
                socketRef.current.disconnect();
                socketRef.current = null;
                setIsChatConnected(false);
                // Do not clear chatMessages here if you want them to persist briefly after disconnect
            }
        };
        // Dependencies that trigger socket connection/disconnection logic
    }, [job, account, jobId, isEmployer, isAssignedFreelancer, isArbitrator, contractOwner]); // Added arbitrator/owner

    // --- Fetch Job Details & Applicants Callback ---
    const fetchJobDataAndApplicants = useCallback(async () => {
        // Reset state before fetching
        setJob(null); setJobDescription(null); setApplicants([]); setSelectedApplicantDetails(null);
        if (!contract || !provider || !jobId ) {
             console.warn("fetchJobDataAndApplicants: Missing contract, provider, or jobId.");
             setLoading(false); return;
        }
        console.log(`Workspaceing data for Job ID: ${jobId}`);
        setLoading(true); setLoadingDescription(false); setLoadingApplicants(false); setLoadingAppData(false);
        // Clear previous errors/success messages related to fetching
        if (setError) setError(''); // Clear global errors if applicable
        setActionError(''); setActionSuccess('');

        try {
            const readContract = contract.connect(provider); // Use provider for read-only calls

            // 1. Fetch Core Job Data
            console.log("Calling contract.getJob...");
            const jobData = await readContract.getJob(jobId);
            console.log("Raw jobData from contract:", jobData);
            if (!jobData || jobData.employer === ZeroAddress || Number(jobData.id) === 0) {
                 throw new Error(`Job #${jobId} not found or has invalid data.`);
            }

            const statusNum = Number(jobData.status);
            // Handle DELETED status immediately
            if (statusNum === 6) {
                setJob({ id: Number(jobData.id), title: jobData.title, status: 'DELETED', rawStatus: statusNum });
                setLoading(false); // Stop loading, display deleted message
                console.log(`Job #${jobId} is marked as DELETED.`);
                // No need to fetch anything else for a deleted job
                return; // Exit early
            }

            // 2. Fetch Escrow Amount
            console.log("Calling contract.getEscrowAmount...");
            const escrowAmount = await readContract.getEscrowAmount(jobId);
            console.log("Raw escrowAmount:", escrowAmount);

            // 3. Format Job Data for State
            const jobStatusText = JobStatus[statusNum] || 'Unknown';
            const isEscrowed = escrowAmount > 0n && escrowAmount === jobData.budget; // Check if escrow amount matches budget

            const newJob = {
                id: Number(jobData.id),
                title: jobData.title,
                descriptionCID: jobData.descriptionCID,
                budget: formatEther(jobData.budget), // Formatted budget string
                employer: jobData.employer,
                freelancer: jobData.freelancer === ZeroAddress ? 'None' : jobData.freelancer,
                status: jobStatusText,
                isEscrowed: isEscrowed,
                rawStatus: statusNum, // Keep raw status number
                rawBudget: jobData.budget, // Keep raw budget BigInt
            };
            console.log("Setting Job State:", newJob);
            setJob(newJob); // Set the main job state

            // 4. Determine User Roles based on newJob data and connected account
            const currentAccountLower = account ? account.toLowerCase() : null;
            const isEmp = !!(currentAccountLower && newJob.employer.toLowerCase() === currentAccountLower);
            const isFln = !!(currentAccountLower && newJob.freelancer !== 'None' && newJob.freelancer.toLowerCase() === currentAccountLower);
            setIsEmployer(isEmp);
            setIsAssignedFreelancer(isFln);
            // Update derived status states
            setIsJobDisputedState(statusNum === 5);
            setIsAwaitingApprovalState(statusNum === 2);
            console.log(`User Roles: isEmployer=${isEmp}, isAssignedFreelancer=${isFln}`);

            // 5. Fetch Job Description from IPFS (if CID exists)
            if (newJob.descriptionCID) {
                setLoadingDescription(true); // Set loading flag for description
                fetchIPFSJson(newJob.descriptionCID, "Description")
                    .then(data => {
                        if (data?.error) { // Handle error object from fetchIPFSJson
                            setJobDescription(`[Error loading description: ${data.error}]`);
                            console.error("IPFS Description Fetch Error:", data.details);
                        } else {
                            setJobDescription(data?.description || "[Description content missing in IPFS data]");
                        }
                    })
                    .catch((err) => { // Catch unexpected errors during the promise chain
                         console.error("Unexpected error fetching description:", err);
                         setJobDescription("[Error loading description]");
                    })
                    .finally(() => setLoadingDescription(false)); // Clear loading flag
            } else {
                setJobDescription("[No description provided by employer]");
                setLoadingDescription(false); // Ensure loading is false if no CID
            }

            // 6. Fetch Applicants (if Employer, or if Job is OPEN and Escrowed for potential applicants)
            // Fetch if employer is viewing OR if job is open & escrowed (for potential applicants/public view)
             if (isEmp || (statusNum === 0 && isEscrowed)) {
                setLoadingApplicants(true); // Set loading flag for applicants
                console.log("Fetching applicants logs for job:", jobId);
                try {
                    // Define the event filter for ApplicationSubmitted for this specific jobId
                    const filter = readContract.filters.ApplicationSubmitted(jobId);
                    // Query the blockchain for logs matching the filter
                    const logs = await readContract.queryFilter(filter, 0, 'latest'); // Check from genesis block to latest
                    console.log(`Found ${logs.length} ApplicationSubmitted logs.`);
                    // Map logs to applicant objects
                    const fetchedApplicants = logs.map(log => ({
                        applicantAddress: log.args.applicant,
                        applicationCID: log.args.applicationCID,
                        // blockNumber: log.blockNumber // Optional: store block number for sorting if needed
                    })).reverse(); // Show newest applications first (optional)

                    // Ensure uniqueness: Get the latest application per address
                    const uniqueApplicantsMap = new Map();
                    fetchedApplicants.forEach(app => {
                        if (!uniqueApplicantsMap.has(app.applicantAddress.toLowerCase())) {
                            uniqueApplicantsMap.set(app.applicantAddress.toLowerCase(), app);
                        }
                        // If you want the *very latest* submission if someone applies multiple times:
                        // uniqueApplicantsMap.set(app.applicantAddress.toLowerCase(), app);
                    });
                    const uniqueApplicants = Array.from(uniqueApplicantsMap.values());

                    console.log("Processed Unique Applicants:", uniqueApplicants);
                    setApplicants(uniqueApplicants); // Update applicants state
                } catch (applicantFetchError) {
                    console.error("Error fetching applicant logs:", applicantFetchError);
                    setActionError("Failed to load applicants list."); // Set user-facing error
                } finally {
                    setLoadingApplicants(false); // Clear loading flag
                }
            } else {
                 console.log("Not fetching applicants (not employer or job not OPEN & Escrowed).");
                 setApplicants([]); // Ensure applicants list is empty if not fetched
                 setLoadingApplicants(false);
            }

        } catch (err) {
            console.error("Error in fetchJobDataAndApplicants:", err);
            // Set user-facing error, prioritize specific error message
            setActionError(err.message || "Failed to fetch job details. Please check the Job ID or try again later.");
            if (!job) setLoading(false); // Stop loading if initial fetch failed completely
        } finally {
            // Ensure all specific loading flags are reset, even if fetch was fast or failed partially
            setLoading(false); // Stop overall loading indicator
            setLoadingDescription(ld => ld ? false : ld);
            setLoadingApplicants(la => la ? false : la);
        }
    }, [contract, provider, jobId, setError, account]); // Dependencies for the callback

    // --- Effect to Trigger Fetching ---
    useEffect(() => {
        // Fetch data only if we have the necessary context and jobId
        if (contract && provider && jobId) {
             fetchJobDataAndApplicants();
        } else {
             // If context/jobId is missing, ensure loading stops
             setLoading(false);
        }
        // This effect runs when the component mounts or when fetchJobDataAndApplicants dependencies change
    }, [fetchJobDataAndApplicants, contract, provider, jobId, account]); // Include account change as it affects roles

    // --- Effect to Fetch Contract Owner / Check Arbitrator Status ---
    useEffect(() => {
        const fetchOwner = async () => {
            // Ensure contract is loaded and seems to have an owner function (simple check)
            if (contract && provider && account && typeof contract.owner === 'function') {
                 console.log("Attempting to fetch contract owner...");
                 try {
                     // Use provider for read-only call
                     const owner = await contract.connect(provider).owner();
                     setContractOwner(owner);
                     // Determine if the currently connected account is the owner/arbitrator
                     const isOwner = account?.toLowerCase() === owner?.toLowerCase();
                     setIsArbitrator(isOwner);
                     console.log("Contract Owner Fetched:", owner, "| Is Current User Arbitrator?", isOwner);
                 } catch (err) {
                     console.error("Failed to fetch contract owner:", err);
                     setIsArbitrator(false); // Assume not arbitrator on error
                     setContractOwner(null);
                     setActionError("Could not verify arbitrator status."); // Optional: inform user
                 }
            } else {
                // Log why owner wasn't fetched
                 if (!contract) console.warn("Cannot fetch owner: Contract not loaded.");
                 else if (!provider) console.warn("Cannot fetch owner: Provider not available.");
                 else if (!account) console.warn("Cannot fetch owner: Account not connected.");
                 else if (typeof contract.owner !== 'function') console.warn("Contract instance seems to be missing an owner() function.");

                 setIsArbitrator(false); // Cannot determine arbitrator
                 setContractOwner(null);
            }
        };

        fetchOwner(); // Execute the async function

        // This effect runs when contract, provider, or account changes.
    }, [contract, provider, account]);

    // --- View Applicant Details Function ---
     const viewApplicantDetails = async (cid) => {
         if (!cid) {
             console.warn("viewApplicantDetails called with no CID.");
             setSelectedApplicantDetails("[Invalid Application CID provided]");
             return;
         }
        console.log(`Workspaceing application details for CID: ${cid}`);
        setLoadingAppData(true); // Start loading indicator for this specific action
        setSelectedApplicantDetails(`Loading application: ${shortenAddress(cid)}...`); // Provide immediate feedback
        try {
            const data = await fetchIPFSJson(cid, "Application");
            if (data?.error) {
                // Handle error object from fetchIPFSJson
                setSelectedApplicantDetails(`[Error loading application: ${data.error}]`);
                console.error("IPFS Application Fetch Error:", data.details);
            } else if (data && typeof data.applicationText === 'string') {
                // Success: Display the application text
                setSelectedApplicantDetails(data.applicationText);
            } else {
                // Data fetched but structure is wrong
                console.warn("Fetched IPFS data missing 'applicationText' property or is not a string:", data);
                setSelectedApplicantDetails(`[Could not parse application details from CID: ${shortenAddress(cid)}. Invalid format.]`);
            }
        } catch (error) {
            // Catch unexpected errors during fetch/processing
            console.error("Error fetching applicant details:", error);
            setSelectedApplicantDetails(`[Error loading application details: ${error.message}]`);
        } finally {
            setLoadingAppData(false); // Stop loading indicator
        }
    };

    // --- Action Handler: Submit Application ---
    const handleSubmitApplication = async () => {
         // 1. Validate prerequisites
         if (!contract || !account || !job || !signer || !applicationText.trim()) {
             setActionError("Cannot submit: Missing connection, job data, signer, or application text.");
             console.warn("Submit Application validation failed:", { contract: !!contract, account: !!account, job: !!job, signer: !!signer, applicationText: applicationText });
             return;
         }
         // Check if user is allowed to apply based on calculated state
         const canSubmitCheck = !isEmployer && isJobOpen && job.isEscrowed && !isJobDisputedState && account && !hasAlreadyApplied;
         if (!canSubmitCheck) {
             setActionError("Cannot submit application now (check job status, escrow, or if you already applied).");
             return;
         }

         // 2. Set loading state
         setActionLoading('SUBMIT_APP'); setActionError(''); setActionSuccess('');

         try {
             // 3. Prepare data and upload to IPFS
             const appDataToPin = {
                 description: `Application for Job #${job.id} by ${account}`,
                 applicationText: applicationText.trim()
             };
             setActionSuccess('Uploading application details to IPFS...'); // User feedback
             const applicationCID = await uploadToPinata(appDataToPin, `JobApplication_${job.id}_${account}`);
             setActionSuccess('Application uploaded. Submitting transaction to blockchain...'); // User feedback

             // 4. Call Smart Contract
             const writeContract = contract.connect(signer); // Get contract instance with signer
             console.log(`Calling contract.submitApplication for Job ID: ${job.id} with CID: ${applicationCID}`);
             const tx = await writeContract.submitApplication(job.id, applicationCID);
             setActionSuccess('Transaction submitted. Waiting for confirmation...'); // User feedback

             // 5. Wait for Transaction Confirmation
             await tx.wait(1); // Wait for 1 block confirmation

             // 6. Handle Success
             setActionSuccess('Application submitted successfully!');
             setShowApplyModal(false); // Close the modal
             setApplicationText(''); // Clear the input field
             fetchJobDataAndApplicants(); // Refresh job data (to update applicants list / hasAlreadyApplied)
             setTimeout(() => setActionSuccess(''), 5000); // Clear success message after 5 seconds

         } catch (err) {
             // 7. Handle Errors
             console.error("Submit Application Error:", err);
             // Try to parse specific revert reasons or fallback to general message
             const message = err.reason || err.data?.message || err.message || "An unknown error occurred.";
             setActionError(`Submit Failed: ${message.substring(0, 150)}...`); // Show specific contract error if available
         } finally {
             // 8. Clear loading state regardless of success/failure
             setActionLoading(null);
         }
     };

    // --- Action Handler: Assign Job ---
    const handleAssignJob = async (freelancerAddress) => {
         // 1. Validate prerequisites
         if (!contract || !account || !job || !signer) {
            setActionError("Cannot assign: Missing connection, job data, or signer."); return;
         }
         if (!isAddress(freelancerAddress) || freelancerAddress === ZeroAddress) {
            setActionError("Invalid freelancer address provided."); return;
         }
         // Check if user is allowed to assign based on calculated state
         const canAssignCheck = isEmployer && isJobOpen && job.isEscrowed && !isJobDisputedState && applicants.length > 0;
         if (!canAssignCheck) {
             setActionError("Cannot assign job now (check status, escrow, role, or if applicants exist)."); return;
         }
         if (freelancerAddress.toLowerCase() === job.employer.toLowerCase()) {
             setActionError("Cannot assign the job to yourself (the employer)."); return;
         }

         // 2. Confirmation Dialog
         if (!window.confirm(`Are you sure you want to assign this job (#${job.id}) to freelancer ${shortenAddress(freelancerAddress)}?`)) {
             return; // User cancelled
         }

         // 3. Set loading state
         setActionLoading('ASSIGN_JOB'); setActionError(''); setActionSuccess('');

         try {
             // 4. Call Smart Contract
             const writeContract = contract.connect(signer);
             console.log(`Calling contract.assignJob for Job ID: ${job.id} to Freelancer: ${freelancerAddress}`);
             const tx = await writeContract.assignJob(job.id, freelancerAddress);
             setActionSuccess('Transaction submitted. Waiting for confirmation...');

             // 5. Wait for Transaction Confirmation
             await tx.wait(1);

             // 6. Handle Success
             setActionSuccess(`Job assigned successfully to ${shortenAddress(freelancerAddress)}!`);
             fetchJobDataAndApplicants(); // Refresh job data (status will change, freelancer assigned)
             setSelectedApplicantDetails(null); // Clear selected applicant details if open
             setTimeout(() => setActionSuccess(''), 5000);

         } catch (err) {
             // 7. Handle Errors
             console.error("Assign Job Error:", err);
             const message = err.reason || err.data?.message || err.message || "An unknown error occurred.";
             setActionError(`Assign Failed: ${message.substring(0, 150)}...`);
         } finally {
             // 8. Clear loading state
             setActionLoading(null);
         }
     };

     // --- Action Handler: Delete Job ---
     const handleDeleteJob = async () => {
         // 1. Validate prerequisites
         if (!contract || !account || !job || !signer) {
             setActionError("Cannot delete: Missing connection, job data, or signer."); return;
         }
         // Check permissions: Only employer can delete, and only if job is OPEN and NOT escrowed
         const canDeleteCheck = isEmployer && isJobOpen && !job.isEscrowed && !isJobDisputedState;
         if (!canDeleteCheck) {
             setActionError("Cannot delete job now (must be OPEN, not escrowed, not disputed, and you must be employer). Refund first if escrowed."); return;
         }

         // 2. Confirmation Dialog (Strong Warning)
         if (!window.confirm("DANGER: Are you absolutely sure you want to delete this job? This action is IRREVERSIBLE and the job data will be effectively lost on-chain (marked deleted).")) {
             return; // User cancelled
         }

         // 3. Set loading state
         setActionLoading('DELETE_JOB'); setActionError(''); setActionSuccess('');

         try {
             // 4. Call Smart Contract
             const writeContract = contract.connect(signer);
             console.log(`Calling contract.deleteJob for Job ID: ${job.id}`);
             const tx = await writeContract.deleteJob(job.id);
             setActionSuccess('Transaction submitted. Waiting for confirmation...');

             // 5. Wait for Transaction Confirmation
             await tx.wait(1);

             // 6. Handle Success
             setActionSuccess('Job deleted successfully!');
             // Option 1: Update state to show deleted status (if fetch handles it)
             // fetchJobDataAndApplicants(); // This might show error/deleted status now
             // Option 2: Navigate away as the job is gone
             navigate('/dashboard/employer'); // Navigate to a relevant page
             // setTimeout(() => setActionSuccess(''), 5000); // Message might not be seen if navigating away

         } catch (err) {
             // 7. Handle Errors
             console.error("Delete Job Error:", err);
             const message = err.reason || err.data?.message || err.message || "An unknown error occurred.";
             setActionError(`Delete Failed: ${message.substring(0, 150)}...`);
         } finally {
             // 8. Clear loading state
             setActionLoading(null);
         }
     };

     // --- Action Handler: Withdraw Application (Freelancer cancels assignment) ---
     const handleWithdrawApplication = async () => {
         // 1. Validate prerequisites
         if (!contract || !account || !job || !signer) {
             setActionError("Cannot withdraw: Missing connection, job data, or signer."); return;
         }
         // Check permissions: Only assigned freelancer can withdraw, and only if job is ASSIGNED
         const canWithdrawCheck = isAssignedFreelancer && isJobAssigned && !isJobDisputedState;
         if (!canWithdrawCheck) {
             setActionError("Cannot withdraw application now (must be ASSIGNED state, not disputed)."); return;
         }

         // 2. Confirmation Dialog
         if (!window.confirm("Are you sure you want to withdraw from this assigned job? The job will return to the OPEN state, allowing the employer to assign someone else.")) {
             return; // User cancelled
         }

         // 3. Set loading state
         setActionLoading('WITHDRAW_APP'); setActionError(''); setActionSuccess('');

         try {
             // 4. Call Smart Contract
             const writeContract = contract.connect(signer);
             console.log(`Calling contract.withdrawApplication for Job ID: ${job.id}`);
             const tx = await writeContract.withdrawApplication(job.id);
             setActionSuccess('Transaction submitted. Waiting for confirmation...');

             // 5. Wait for Transaction Confirmation
             await tx.wait(1);

             // 6. Handle Success
             setActionSuccess('Application withdrawn successfully! Job is now OPEN again.');
             fetchJobDataAndApplicants(); // Refresh job data (status changes, freelancer removed)
             setTimeout(() => setActionSuccess(''), 5000);

         } catch (err) {
             // 7. Handle Errors
             console.error("Withdraw Application Error:", err);
             const message = err.reason || err.data?.message || err.message || "An unknown error occurred.";
             setActionError(`Withdraw Failed: ${message.substring(0, 150)}...`);
         } finally {
             // 8. Clear loading state
             setActionLoading(null);
         }
     };

    // --- Action Handler: Standard Actions (Escrow, Release, Refund, Raise Dispute) ---
    const handleStandardAction = async (actionType) => {
        // 1. Validate prerequisites
        if (!contract || !account || !job || !signer) {
            setActionError("Cannot perform action: Missing connection, job data, or signer."); return;
        }

        let confirmNeeded = false;
        let confirmMsg = '';
        let isAllowed = false;
        let contractCall = null; // To store the async function call
        let callOptions = {}; // To store options like { value: ... }

        // Define permissions/state checks using derived state variables
        const canEscrowCheck = isEmployer && isJobOpen && !job.isEscrowed && !isJobDisputedState;
        const canReleaseCheck = isEmployer && isAwaitingApprovalState && !isJobDisputedState;
        const canRefundCheck = isEmployer && isJobOpen && job.isEscrowed && !isJobDisputedState; // Can only refund OPEN escrowed jobs
        const canRaiseDisputeCheck = (isEmployer || isAssignedFreelancer) && (isJobAssigned || isAwaitingApprovalState) && !isJobDisputedState;

        const writeContract = contract.connect(signer); // Get contract instance with signer
        const currentJobId = job.id; // Use consistent variable

        // 2. Determine Action Details and Permissions
        switch (actionType) {
            case 'ESCROW':
                isAllowed = canEscrowCheck;
                if (!isAllowed) { setActionError("Cannot Escrow now (must be OPEN, not escrowed, not disputed)."); return; }
                if (!job.rawBudget || job.rawBudget <= 0n) { setActionError("Job budget data missing or invalid for escrow."); return; }
                confirmMsg = `Confirm escrowing ${job.budget} ETH for Job #${currentJobId}?`;
                confirmNeeded = true;
                callOptions = { value: job.rawBudget };
                contractCall = () => writeContract.escrowFunds(currentJobId, callOptions);
                break;

            case 'RELEASE':
                isAllowed = canReleaseCheck;
                if (!isAllowed) { setActionError("Cannot Release payment now (must be AWAITING_APPROVAL, not disputed)."); return; }
                confirmMsg = `Are you sure you want to release payment of ${job.budget} ETH to the freelancer for Job #${currentJobId}?`;
                confirmNeeded = true;
                contractCall = () => writeContract.releasePayment(currentJobId);
                break;

            case 'REFUND':
                isAllowed = canRefundCheck;
                if (!isAllowed) { setActionError("Cannot request Refund now (must be OPEN, escrowed, not disputed)."); return; }
                confirmMsg = `Are you sure you want to request a refund of ${job.budget} ETH for Job #${currentJobId}? This requires the job to be OPEN.`;
                confirmNeeded = true;
                contractCall = () => writeContract.refundEmployer(currentJobId);
                break;

            case 'RAISE_DISPUTE':
                isAllowed = canRaiseDisputeCheck;
                if (!isAllowed) { setActionError("Cannot Raise Dispute now (must be ASSIGNED or AWAITING_APPROVAL, not already disputed)."); return; }
                confirmMsg = `Are you sure you want to raise a dispute for Job #${currentJobId}? Funds will be locked pending arbitrator review.`;
                confirmNeeded = true;
                contractCall = () => writeContract.raiseDispute(currentJobId);
                break;

            default:
                setActionError(`Unknown standard action type: ${actionType}`);
                return;
        }

        // 3. Confirmation Dialog
        if (confirmNeeded && !window.confirm(confirmMsg)) {
            return; // User cancelled
        }

        // 4. Set loading state
        setActionLoading(actionType); setActionError(''); setActionSuccess('');

        try {
            // 5. Call Smart Contract
            if (!contractCall) throw new Error("Contract call function not defined."); // Should not happen
            console.log(`Calling contract for action: ${actionType} on Job ID: ${currentJobId}`);
            const tx = await contractCall();
            setActionSuccess('Transaction submitted. Waiting for confirmation...');

            // 6. Wait for Transaction Confirmation
            await tx.wait(1);

            // 7. Handle Success
            setActionSuccess(`${actionType.replace('_', ' ')} successful!`);
            fetchJobDataAndApplicants(); // Refresh job data (status, escrow, etc., will change)
            setTimeout(() => setActionSuccess(''), 5000);

        } catch (err) {
            // 8. Handle Errors
            console.error(`${actionType} Error:`, err);
            const message = err.reason || err.data?.message || err.message || "An unknown error occurred.";
            setActionError(`${actionType.replace('_', ' ')} Failed: ${message.substring(0, 150)}...`);
        } finally {
            // 9. Clear loading state
            setActionLoading(null);
        }
    };

     // --- Action Handler: Mark Work Done (Freelancer) ---
     const handleMarkWorkDone = async () => {
         // 1. Validate prerequisites
         if (!contract || !account || !job || !signer) {
             setActionError("Cannot mark done: Missing connection, job data, or signer."); return;
         }
         // Check permissions: Only assigned freelancer, job ASSIGNED, not disputed
         const canMarkDoneCheck = isAssignedFreelancer && isJobAssigned && !isJobDisputedState;
         if (!canMarkDoneCheck) {
             setActionError("Cannot mark work done now (must be ASSIGNED, not disputed)."); return;
         }

         // 2. Confirmation Dialog
         if (!window.confirm("Are you sure you have completed the work for this job? This will notify the employer to review and release payment.")) {
             return; // User cancelled
         }

         // 3. Set loading state
         setActionLoading('MARK_DONE'); setActionError(''); setActionSuccess('');

         try {
             // 4. Call Smart Contract
             const writeContract = contract.connect(signer);
             console.log(`Calling contract.markWorkDone for Job ID: ${job.id}`);
             const tx = await writeContract.markWorkDone(job.id);
             setActionSuccess('Transaction submitted. Waiting for confirmation...');

             // 5. Wait for Transaction Confirmation
             await tx.wait(1);

             // 6. Handle Success
             setActionSuccess('Work marked as done successfully! Employer has been notified.');
             fetchJobDataAndApplicants(); // Refresh job data (status changes to AWAITING_APPROVAL)
             setTimeout(() => setActionSuccess(''), 5000);

         } catch (err) {
             // 7. Handle Errors
             console.error("Mark Work Done Error:", err);
             const message = err.reason || err.data?.message || err.message || "An unknown error occurred.";
             setActionError(`Mark Done Failed: ${message.substring(0, 150)}...`);
         } finally {
             // 8. Clear loading state
             setActionLoading(null);
         }
     };

     // --- Action Handler: Resolve Dispute (Arbitrator) ---
     const handleResolveDispute = async () => {
        // 1. Validate prerequisites
        if (!contract || !account || !job || !signer) {
             setActionError("Cannot resolve: Missing connection, job data, or signer."); return;
        }
        // Check permissions: Must be arbitrator and job must be disputed
        const canResolveCheck = isArbitrator && isJobDisputedState;
        if (!canResolveCheck) {
             setActionError("Cannot resolve dispute: Only the arbitrator can resolve disputed jobs.");
             return;
        }
        if (job.freelancer === 'None') {
            setActionError("Cannot resolve dispute: No freelancer assigned to award funds to."); return;
        }

        // 2. Confirmation Dialog (Clear about the outcome)
        if (!window.confirm(`ARBITRATOR ACTION: Are you sure you want to resolve this dispute for Job #${job.id} in favor of the Freelancer (${shortenAddress(job.freelancer)})? This will release the escrowed funds (${job.budget} ETH) to them and mark the job as COMPLETED.`)) {
            return; // User cancelled
        }

        // 3. Set loading state
        setActionLoading('RESOLVE_DISPUTE'); setActionError(''); setActionSuccess('');
        try {
            // 4. Call Smart Contract
            const writeContract = contract.connect(signer);
            // --- !!! IMPORTANT: ASSUMPTION !!! ---
            // Assumes your contract has: resolveDispute(uint256 jobId, bool awardToFreelancer)
            // Adjust the function name and parameters if your contract is different.
            const awardToFreelancer = true; // Explicitly awarding to freelancer based on button/confirmation intent
            console.log(`Calling contract.resolveDispute for Job ID: ${job.id}, AwardToFreelancer: ${awardToFreelancer}`);
            const tx = await writeContract.resolveDispute(job.id, awardToFreelancer);
            // --- End Assumption ---

            setActionSuccess('Transaction submitted. Waiting for confirmation...');

            // 5. Wait for Transaction Confirmation
            await tx.wait(1);

            // 6. Handle Success
            setActionSuccess('Dispute resolved successfully in favor of the freelancer! Payment released.');
            fetchJobDataAndApplicants(); // Refresh job data (status becomes COMPLETED)
            setTimeout(() => setActionSuccess(''), 7000); // Longer timeout for important messages

        } catch (err) {
            // 7. Handle Errors
            console.error("Resolve Dispute Error:", err);
            const message = err.reason || err.data?.message || err.message || "An unknown error occurred.";
            setActionError(`Resolve Dispute Failed: ${message.substring(0, 150)}...`);
        } finally {
            // 8. Clear loading state
            setActionLoading(null);
        }
    };

    // --- Action Handler: Send Chat Message ---
    const handleSendMessage = () => {
        // 1. Validate prerequisites
        if (!newMessage.trim()) {
             // Optionally show a temporary error or just ignore empty sends
             // setActionError("Message cannot be empty."); setTimeout(() => setActionError(''), 3000);
             return;
        }
        if (!account) { setActionError("Connect wallet to send messages."); setTimeout(() => setActionError(''), 3000); return; }
        if (!job) { setActionError("Job data not loaded."); setTimeout(() => setActionError(''), 3000); return; }
        if (!socketRef.current || !socketRef.current.connected) {
            setActionError("Chat not connected. Cannot send message.");
            console.warn("Attempted to send message while socket disconnected.");
            setTimeout(() => setActionError(''), 3000);
            return;
        }

        // 2. Determine sender display info
        let senderDisplay = shortenAddress(account);
        if (isEmployer) senderDisplay += ' (Employer)';
        else if (isAssignedFreelancer) senderDisplay += ' (Freelancer)';
        else if (isArbitrator) senderDisplay += ' (Arbitrator)';

        // 3. Prepare message payload
        const messageToSend = {
            jobId: job.id.toString(), // Ensure jobId is string for socket transmission
            sender: account,
            senderDisplay: senderDisplay,
            text: newMessage.trim(),
            timestamp: Date.now(),
            // Include roles for potential backend logic/filtering
            senderIsEmployer: isEmployer,
            senderIsFreelancer: isAssignedFreelancer,
            senderIsArbitrator: isArbitrator
        };

        // 4. Emit message via WebSocket
        console.log("Emitting live message:", messageToSend);
        socketRef.current.emit('sendMessage', messageToSend);

        // 5. Clear input and any previous errors
        setNewMessage('');
        setActionError('');
        // Note: We rely on the 'receiveMessage' handler to add the message to the display,
        // avoiding duplicate display if the server echoes the message back.
    };


    // --- Render Logic ---

    // Display loading message if still loading initial data
    if (loading && !job) return <p className="loading-message">Loading job details...</p>;

    // Display error if fetching failed and no job data loaded
    if (!job && actionError) return <h2 className="info-message error-message">{actionError}</h2>;

    // Display deleted message if job status is DELETED
    if (job && job.status === 'DELETED') return <h2 className="info-message">Job #{jobId} has been deleted.</h2>;

    // Display generic message if job is somehow null after loading attempt
    if (!job) return <p className="info-message">Job details could not be loaded. Please try again later.</p>;

    // --- Derived States for Conditional Rendering --- (Recalculate based on fetched job state)
    const isJobOpen = job.rawStatus === 0;
    const isJobAssigned = job.rawStatus === 1;
    const isJobAwaiting = job.rawStatus === 2; // Same as isAwaitingApprovalState
    const isJobCompleted = job.rawStatus === 3;
    const isJobRefunded = job.rawStatus === 4;
    const isJobDisputed = job.rawStatus === 5; // Same as isJobDisputedState

    // Check if the current user (non-employer/freelancer) has already applied
    const hasAlreadyApplied = account && !isEmployer && !isAssignedFreelancer && applicants.some(
        app => app.applicantAddress.toLowerCase() === account.toLowerCase()
    );

    // --- Permissions for Action Buttons --- (Recalculate based on latest state)
    const canSubmitApplication = !isEmployer && !isAssignedFreelancer && isJobOpen && job.isEscrowed && !isJobDisputed && account && !hasAlreadyApplied;
    const canEscrow = isEmployer && isJobOpen && !job.isEscrowed && !isJobDisputed;
    const canDelete = isEmployer && isJobOpen && !job.isEscrowed && !isJobDisputed; // Can only delete OPEN, non-escrowed, non-disputed jobs
    const canAssign = isEmployer && isJobOpen && job.isEscrowed && !isJobDisputed && applicants.length > 0;
    const canWithdraw = isAssignedFreelancer && isJobAssigned && !isJobDisputed;
    const canMarkWorkDone = isAssignedFreelancer && isJobAssigned && !isJobDisputed;
    const canRelease = isEmployer && isJobAwaiting && !isJobDisputed;
    const canRaiseDispute = (isEmployer || isAssignedFreelancer) && (isJobAssigned || isJobAwaiting) && !isJobDisputed;
    const canRefund = isEmployer && isJobOpen && job.isEscrowed && !isJobDisputed; // Refund only possible when OPEN and escrowed
    const canResolveDispute = isArbitrator && isJobDisputed; // Arbitrator can resolve disputed jobs

    // Determine chat visibility
    const shouldShowChat = job && account && (isJobAssigned || isJobAwaiting || isJobDisputed) && (isEmployer || isAssignedFreelancer || isArbitrator);
    const statusColor = getStatusColor(job.status);

    /*
    // --- Debugging Logs Block (Commented out for final version) ---
    console.log("--- Button Visibility Check ---");
    console.log("isEmployer:", isEmployer);
    console.log("isJobOpen:", isJobOpen, "(rawStatus:", job?.rawStatus, ")");
    console.log("job.isEscrowed:", job?.isEscrowed);
    console.log("isJobDisputedState:", isJobDisputedState);
    console.log("account:", account);
    console.log("hasAlreadyApplied:", hasAlreadyApplied);
    console.log(">>> Calculated canSubmitApplication:", canSubmitApplication);
    // --- End Debugging Logs Block ---
    */

    return (
        <div className="job-detail-layout-container">

            {/* --- COLUMN 1: Job Details & Actions --- */}
            <div className="job-details-column">
                <h2>{job.title} (#{job.id})</h2>

                {/* Dispute Alert Box */}
                {isJobDisputed && (
                    <div className="dispute-alert-box">
                        Job Disputed! Resolution required by Arbitrator ({shortenAddress(contractOwner || 'N/A')}). Use chat for discussion.
                    </div>
                )}

                {/* Job Detail Card */}
                <div className="job-detail-card" style={{ borderLeft: `5px solid ${statusColor}` }}>
                    {/* Meta Info Badges */}
                    <div className="job-meta-info">
                        <span className={`job-meta-badge status-${job.status?.toLowerCase().replace('_', '')} ${isJobDisputed ? 'disputed-pulse' : ''}`} title={`Status: ${job.status}`}>{job.status.replace('_', ' ')}</span>
                        <span className="job-meta-badge budget">{job.budget} ETH</span>
                        <span className={`job-meta-badge escrow-${job.isEscrowed ? 'yes' : 'no'}`}>Escrowed: {job.isEscrowed ? 'Yes' : 'No'}</span>
                    </div>

                    {/* Employer/Freelancer Info */}
                    <p><strong>Employer:</strong> {shortenAddress(job.employer)}</p>
                    {job.freelancer !== 'None' && <p><strong>Freelancer:</strong> {shortenAddress(job.freelancer)}</p>}

                    {/* Description */}
                    <p><strong>Description:</strong></p>
                    {loadingDescription ? ( <p className="loading-message job-description-text"><i>Loading description...</i></p> )
                     : ( <p className="job-description-text">{jobDescription || "[N/A]"}</p> )} {/* Ensure description is treated as text */}

                    {/* --- ACTION BUTTONS --- */}
                    <div className="job-actions">
                        {/* Employer Actions */}
                        {isEmployer && !isJobCompleted && !isJobRefunded && ( <>
                            {canEscrow && <button className="action-button escrow" onClick={() => handleStandardAction('ESCROW')} disabled={!!actionLoading}>Escrow Funds</button>}
                            {canRelease && <button className="action-button release" onClick={() => handleStandardAction('RELEASE')} disabled={!!actionLoading}>Release Payment</button>}
                            {canRefund && <button className="action-button refund" onClick={() => handleStandardAction('REFUND')} disabled={!!actionLoading}>Refund Employer</button>}
                            {canDelete && <button className="action-button delete" onClick={handleDeleteJob} disabled={!!actionLoading}>Delete Job</button>}
                        </> )}
                        {/* Freelancer Actions */}
                        {isAssignedFreelancer && !isJobCompleted && !isJobRefunded && ( <>
                            {canMarkWorkDone && <button className="action-button mark-done" onClick={handleMarkWorkDone} disabled={!!actionLoading}>Mark Work Done</button>}
                            {canWithdraw && <button className="action-button withdraw" onClick={handleWithdrawApplication} disabled={!!actionLoading}>Withdraw Application</button>}
                        </> )}
                         {/* Potential Freelancer Actions */}
                         {canSubmitApplication && ( <button className="action-button apply" onClick={() => setShowApplyModal(true)} disabled={!!actionLoading}>Submit Application</button> )}
                         {/* Shared Actions */}
                         {canRaiseDispute && <button className="action-button dispute" onClick={() => handleStandardAction('RAISE_DISPUTE')} disabled={!!actionLoading}>Raise Dispute</button>}
                         {/* Arbitrator Action */}
                         {canResolveDispute && <button className="action-button resolve-dispute" onClick={handleResolveDispute} disabled={!!actionLoading}>Resolve Dispute (Award to Freelancer)</button>}

                        {/* --- STATUS MESSAGES --- */}
                        {/* Final Statuses */}
                        {isJobCompleted && <p className="final-status-message success">Job Completed. Payment released.</p>}
                        {isJobRefunded && <p className="final-status-message">Job Refunded.</p>}
                        {/* Dispute Status */}
                        {isJobDisputed && !isArbitrator && <p className="final-status-message disputed">Job Disputed. Waiting for arbitrator resolution.</p>}
                        {isJobDisputed && isArbitrator && <p className="final-status-message disputed action-required">Job Disputed. Please review the chat and resolve.</p>}
                        {/* Intermediate Statuses/Infos */}
                        {isJobAwaiting && isAssignedFreelancer && !isJobDisputed && ( <p className="info-message approval-info-inline">Work submitted. Waiting for employer review...</p> )}
                        {isJobAwaiting && isEmployer && !isJobDisputed && ( <p className="info-message approval-info-inline action-required">Freelancer marked work done. Please review and release payment or raise dispute.</p> )}
                        {hasAlreadyApplied && ( <p className="info-message applied-info">You have already submitted an application for this job.</p> )}
                        {!job.isEscrowed && isJobOpen && !isEmployer && !isAssignedFreelancer && !hasAlreadyApplied && ( <p className="info-message">Waiting for employer to escrow funds before applications can be submitted.</p> )}
                         {!job.isEscrowed && isJobOpen && isEmployer && !isAssignedFreelancer && ( <p className="info-message action-required">Please escrow funds to allow freelancers to apply.</p> )}

                    </div> {/* End job-actions */}

                    {/* Action Loading/Error/Success Indicators */}
                    {actionLoading && <p className="loading-message action-loading">Processing {actionLoading.replace(/_/g, ' ')}...</p>}
                    {actionError && <p className="error-message action-error">{actionError}</p>}
                    {actionSuccess && <p className="success-message action-success">{actionSuccess}</p>}

                </div> {/* End job-detail-card */}

                {/* --- Applicants Section (Shown to Employer when relevant) --- */}
                {isEmployer && isJobOpen && job.isEscrowed && !isJobDisputed && (
                    <div className="applicants-section card">
                        <h3>Applicants</h3>
                        {loadingApplicants ? <p className="loading-message">Loading applicants...</p> :
                            applicants.length === 0 ? <p>No applications submitted yet.</p> : (
                                <ul className="applicant-list">
                                    {applicants.map(app => (
                                        <li key={app.applicantAddress} className="applicant-item">
                                            <span className="applicant-address" title={app.applicantAddress}>{shortenAddress(app.applicantAddress)}</span>
                                            <div className="applicant-actions">
                                                <button className="view-details-button" onClick={() => viewApplicantDetails(app.applicationCID)} disabled={loadingAppData || !!actionLoading}>View Details</button>
                                                {/* Assign button only active if job is assignable */}
                                                <button className="action-button assign" onClick={() => handleAssignJob(app.applicantAddress)} disabled={!canAssign || !!actionLoading}>Assign</button>
                                            </div>
                                        </li>
                                    ))}
                                </ul>
                            )
                        }
                        {/* Display selected applicant details when loaded */}
                        {selectedApplicantDetails && (
                            <div className="applicant-details-display card">
                                <h4>Application Details:</h4>
                                {/* Use 'pre' for preserving whitespace/newlines in application text */}
                                <pre className="applicant-details-content">{selectedApplicantDetails}</pre>
                            </div>
                        )}
                    </div>
                )}

                {/* Back Button */}
                <button className="back-button" onClick={() => navigate(-1)} >&larr; Back</button>

            </div> {/* End job-details-column */}


            {/* --- COLUMN 2: Chat Area --- */}
            <div className="chat-column">
                {shouldShowChat ? (
                    <div className="live-chat-box card">
                        {/* Chat Header */}
                        <h3>
                            {isJobDisputed ? 'Dispute Discussion' : 'Job Chat'}
                            {/* Connection Status Indicator */}
                            {!isChatConnected && <span className="chat-status connecting" title="Attempting to connect to chat server...">(Connecting...)</span>}
                            {isChatConnected && <span className="chat-status connected" title="Live chat connected">(Connected)</span>}
                        </h3>

                        {/* Message Display Area */}
                        <div className="chat-messages-area">
                            {/* Placeholder messages based on connection/message state */}
                            {chatMessages.length === 0 && isChatConnected && <p className="chat-message system">Live chat session started. Send a message!</p>}
                            {chatMessages.length === 0 && !isChatConnected && <p className="chat-message system">Attempting to connect to live chat...</p>}

                            {/* Render actual chat messages */}
                            {chatMessages.map((msg, index) => (
                                <div key={`${msg.sender}-${msg.timestamp}-${index}`} // Use a slightly more robust key
                                     className={`chat-message ${msg.isSystem ? 'system' : (msg.sender?.toLowerCase() === account?.toLowerCase() ? 'mine' : 'theirs')}`}>
                                    {/* Display sender info only for messages from others */}
                                    {!msg.isSystem && msg.sender?.toLowerCase() !== account?.toLowerCase() && (
                                        <span className="sender-info" title={msg.sender}>{msg.senderDisplay || shortenAddress(msg.sender)}:</span>
                                    )}
                                    <p className="message-text">{msg.text}</p>
                                    {/* Display timestamp */}
                                    {msg.timestamp && <span className="chat-timestamp">{new Date(msg.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</span>}
                                </div>
                            ))}
                            {/* Empty div at the end for auto-scrolling */}
                            <div ref={chatEndRef} />
                        </div>

                        {/* Message Input Area */}
                        <div className="chat-input-area">
                            <textarea
                                value={newMessage}
                                onChange={(e) => setNewMessage(e.target.value)}
                                placeholder={isChatConnected ? "Type your message..." : "Connecting to chat..."}
                                rows="3"
                                disabled={!account || !isChatConnected || !!actionLoading} // Disable input if not connected or action pending
                                onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); handleSendMessage(); } }} // Send on Enter (without Shift)
                            />
                            <button
                                onClick={handleSendMessage}
                                disabled={!newMessage.trim() || !account || !isChatConnected || !!actionLoading} // Disable send if no text, not connected, or action pending
                            >
                                Send
                            </button>
                        </div>

                        {/* Chat Footer Notes/Status */}
                        <p className="info-message chat-backend-note">Note: Chat messages are live and not stored permanently on-chain. They disappear on refresh.</p>
                        {!isChatConnected && job && shouldShowChat && <p className="error-message chat-backend-note">Chat disconnected. Cannot send or receive messages.</p>}

                    </div> // End live-chat-box
                ) : (
                    // Placeholder shown when chat is not active/available
                    <div className="chat-placeholder card">
                        <h3>Chat Area</h3>
                        {loading && <p className="loading-message">Loading job details...</p>}
                        {/* Explain why chat might be disabled */}
                        {!loading && job && !(isJobAssigned || isJobAwaiting || isJobDisputed) && <p>Chat only available for Assigned, Awaiting Approval, or Disputed jobs.</p>}
                        {!loading && job && (isJobAssigned || isJobAwaiting || isJobDisputed) && !(isEmployer || isAssignedFreelancer || isArbitrator) && <p>Only the Employer, assigned Freelancer, or Arbitrator can access the chat for this job status.</p>}
                        {!loading && !job && !actionError && <p>Could not load job details.</p>}
                        {!loading && !account && <p>Connect your wallet to view job details and access chat if applicable.</p>}
                    </div>
                )}
            </div> {/* End chat-column */}


            {/* --- Apply Modal (Shown only when showApplyModal is true) --- */}
            {showApplyModal && (
                <div className="modal-backdrop" onClick={() => setShowApplyModal(false)}> {/* Closes modal on backdrop click */}
                    <div className="modal-content" onClick={(e) => e.stopPropagation()}> {/* Prevents modal close on content click */}
                        <h3>Submit Your Application for "{job?.title}"</h3>
                        <textarea
                            rows="6"
                            placeholder="Explain why you are a good fit for this job. Include relevant experience and links (e.g., portfolio, resume, GitHub)." // More descriptive placeholder
                            value={applicationText}
                            onChange={(e) => setApplicationText(e.target.value)}
                            disabled={actionLoading === 'SUBMIT_APP'} // Disable while submitting
                            autoFocus // Focus the textarea when modal opens
                        />
                        <div className="modal-actions">
                            <button onClick={() => setShowApplyModal(false)} disabled={actionLoading === 'SUBMIT_APP'} className="button-secondary">Cancel</button>
                            <button
                                onClick={handleSubmitApplication}
                                disabled={!applicationText.trim() || actionLoading === 'SUBMIT_APP'} // Disable if no text or submitting
                                className="button-primary">
                                {actionLoading === 'SUBMIT_APP' ? 'Submitting...' : 'Submit Application'}
                            </button>
                        </div>
                         {/* Show loading/error specific to modal submission */}
                         {actionLoading === 'SUBMIT_APP' && <p className="loading-message modal-status">{actionSuccess || 'Processing submission...'}</p>}
                         {actionError && actionLoading === 'SUBMIT_APP' && <p className="error-message modal-status">{actionError}</p>}
                    </div>
                </div>
            )}

        </div> // End job-detail-layout-container
    );
}

export default JobDetail; // Ensure component is exported